import { resolveBranchQuarantineWarehouseTx } from '../inventory/quarantine-warehouse.js';
import { and, eq } from 'drizzle-orm';
import { transitionInvoiceSettlement } from '@tezaccount/accounting-core';
import {
  auditLogs,
  customers,
  invoiceUnitSlices,
  salesInvoiceLines,
  salesInvoices,
  withTenantTx,
  type TezAccountDb,
} from '@tezaccount/db';
import { isWalkInCustomerName, minorToNumber, type CreateSalesCreditInput } from '@tezaccount/shared';
import { DomainError, NotFoundError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { resolveTenantDefaultsTx } from '../../infra/tenant-context.js';
import { nextDocumentNumberTx } from '../ledger/document-sequence.js';
import { postJournalInTx } from '../ledger/journal-writer.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';
import { assertSettlementAvailableTx } from '../ledger/settlement-availability.js';
import { prepareSalesCreditLinesTx } from './sales-credit-lines.helper.js';
import { persistCreditRestockLotsTx } from './sales-credit-restock.helper.js';
import {
  postSalesCreditCashRefundTx,
  resolveCreditRefundDecision,
} from './sales-credit-refund.helper.js';

export async function createSalesCreditNote(
  db: TezAccountDb,
  input: CreateSalesCreditInput & {
    organizationId: string;
    actorId?: string;
    canPostCashRefund?: boolean;
    idempotencyKey?: string;
  }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const { organizationId, actorId, canPostCashRefund = true, idempotencyKey, ...payload } = input;
    const { result, replayed } = await runIdempotentTx(tx, {
      organizationId,
      scope: 'POST:/api/sales/credits',
      idempotencyKey,
      requestPayload: payload,
      statusCode: 201,
      execute: async () => {
        const [defaults, [invMeta]] = await Promise.all([
          resolveTenantDefaultsTx(tx, organizationId),
          tx.select({ customerId: salesInvoices.customerId }).from(salesInvoices)
            .where(and(eq(salesInvoices.id, payload.invoiceId), eq(salesInvoices.organizationId, organizationId))).limit(1),
        ]);

        if (!invMeta) {
          throw new NotFoundError('Sales invoice not found for credit note');
        }

        /* Lock customer BEFORE locking invoice to prevent receipt/credit deadlocks */
        const [custRow] = await tx.select({ id: customers.id, businessName: customers.businessName }).from(customers)
          .where(and(eq(customers.id, invMeta.customerId), eq(customers.organizationId, organizationId))).for('no key update');
        const [invoice] = await tx.select().from(salesInvoices)
          .where(and(eq(salesInvoices.id, payload.invoiceId), eq(salesInvoices.organizationId, organizationId))).for('update');

        if (!invoice || invoice.docType !== 'SI') {
          throw new NotFoundError('Sales invoice not found for credit note');
        }

        if (invoice.status === 'draft' || invoice.status === 'pending_approval' || invoice.status === 'voided') {
          throw new DomainError(`Cannot issue credit note against ${invoice.status} invoice`, 400, 'INVALID_INVOICE_STATUS');
        }

        if (payload.creditDate < invoice.invoiceDate) {
          throw new DomainError('Credit note date cannot precede invoice date', 400, 'INVALID_CREDIT_DATE');
        }

        const slices = await tx.select().from(invoiceUnitSlices)
          .where(and(eq(invoiceUnitSlices.documentType, 'SI'), eq(invoiceUnitSlices.documentId, invoice.id), eq(invoiceUnitSlices.organizationId, organizationId)))
          .for('update');
        const sliceByUnit = new Map(slices.map((s) => [s.businessUnitId, s]));
        const built = await prepareSalesCreditLinesTx(tx, {
          organizationId, invoiceId: invoice.id, invoiceNumber: invoice.invoiceNumber, creditDate: payload.creditDate,
          restockType: payload.restockType, reqLines: payload.lines,
        });

        let appliedToInvoice = 0n;
        let surplusMinor = 0n;
        const surplusByUnit = new Map<string, bigint>();
        const unappliedByUnit: Record<string, string> = {};

        for (const [unitId, amount] of built.creditByUnit.entries()) {
          /* Always credit 230201 Debtors; cash refund posts paired RSR voucher */
          built.glLines.push({
            accountCode: NOMINAL_CODES.DEBTORS, description: `AR credit ${invoice.invoiceNumber}`,
            debitBaseMinor: 0n, creditBaseMinor: amount, businessUnitId: unitId, partyType: 'customer', partyId: invoice.customerId,
          });
          const slice = sliceByUnit.get(unitId);
          let sliceCredit = 0n;

          if (slice && slice.remainingAmountMinor > 0n) {
            sliceCredit = amount > slice.remainingAmountMinor ? slice.remainingAmountMinor : amount;
            appliedToInvoice += sliceCredit;
            await tx.update(invoiceUnitSlices)
              .set({ creditedAmountMinor: slice.creditedAmountMinor + sliceCredit, remainingAmountMinor: slice.remainingAmountMinor - sliceCredit })
              .where(and(eq(invoiceUnitSlices.id, slice.id), eq(invoiceUnitSlices.organizationId, organizationId)));
          }

          if (amount > sliceCredit) {
            const unitSurplus = amount - sliceCredit;

            surplusMinor += unitSurplus;
            surplusByUnit.set(unitId, unitSurplus);
            unappliedByUnit[unitId] = unitSurplus.toString();
          }
        }

        await assertSettlementAvailableTx(tx, 'SI', [invoice.id], payload.creditDate);

        const isWalkIn = isWalkInCustomerName(custRow?.businessName ?? '');
        const effectiveRefundMode = resolveCreditRefundDecision({
          requestedMode: payload.refundMode,
          isWalkIn,
          surplusMinor,
          canPostCashRefund,
        });
        const cashRefundMinor = effectiveRefundMode === 'cash_refund' ? surplusMinor : 0n;
        const branchId = invoice.branchId ?? defaults.branchId;
        const quarWhId = payload.restockType === 'quarantine_claim'
          ? await resolveBranchQuarantineWarehouseTx(tx, organizationId, branchId)
          : defaults.quarantineWarehouseId;
        const scNumber = await nextDocumentNumberTx(tx, organizationId, branchId, 'SC', payload.creditDate);
        const [scDoc] = await tx.insert(salesInvoices).values({
          organizationId, branchId, docType: 'SC', invoiceNumber: scNumber, customerId: invoice.customerId,
          invoiceDate: payload.creditDate, dueDate: payload.creditDate, subtotalMinor: built.totalSubMinor,
          taxMinor: built.totalTaxMinor, totalMinor: built.totalCreditMinor, paidMinor: built.totalCreditMinor,
          creditedMinor: appliedToInvoice + cashRefundMinor, balanceDueMinor: 0n, status: 'paid',
          reference: invoice.invoiceNumber, notes: payload.notes ?? null,
        }).returning();

        if (!scDoc) {
          throw new DomainError('Failed to create sales credit document', 500, 'SC_INSERT_FAILED');
        }

        const journal = await postJournalInTx(tx, {
          organizationId, branchId, actorId, voucherType: 'SC', voucherNo: scNumber, entryDate: payload.creditDate,
          reference: invoice.invoiceNumber, memo: payload.notes ?? `Sales Credit against ${invoice.invoiceNumber}`,
          sourceEntityType: 'sales_credit', sourceEntityId: scDoc.id, lines: built.glLines,
        });

        await tx.update(salesInvoices).set({ journalEntryId: journal.id })
          .where(and(eq(salesInvoices.id, scDoc.id), eq(salesInvoices.organizationId, organizationId)));

        await tx.insert(salesInvoiceLines).values(
          built.prepared.map((item, idx) => {
            const qtyStr = (Number(item.reqQtyScaled) / 10_000).toFixed(4);
            const whId = payload.restockType === 'quarantine_claim' ? quarWhId : (item.warehouseId ?? defaults.mainWarehouseId);

            return {
              organizationId, invoiceId: scDoc.id, lineNo: idx + 1, productId: item.productId,
              serialNumber: item.serialNumber, soldProductCode: item.soldProductCode, soldProductName: item.soldProductName,
              businessUnitId: item.businessUnitId, warehouseId: whId, uomId: item.uomId,
              qtyUom: qtyStr, qtyBase: qtyStr, unitPriceMinor: item.unitPriceMinor,
              discountBps: item.discountBps, discountMinor: 0n, taxBps: item.taxBps, taxMinor: item.lineTaxMinor,
              lineTotalMinor: item.lineCreditMinor,
            };
          })
        );

        const lotIdsByLine = await persistCreditRestockLotsTx(tx, {
          organizationId, scDocId: scDoc.id, scNumber, creditDate: payload.creditDate,
          restockType: payload.restockType, quarantineWarehouseId: quarWhId,
          defaultMainWarehouseId: defaults.mainWarehouseId, prepared: built.prepared,
        });

        const nextBalance = invoice.balanceDueMinor > appliedToInvoice ? invoice.balanceDueMinor - appliedToInvoice : 0n;
        const nextCredited = invoice.creditedMinor + appliedToInvoice;
        const nextStatus =
          invoice.status === 'paid' || appliedToInvoice === 0n
            ? invoice.status
            : transitionInvoiceSettlement(invoice.status, {
                balanceDueMinor: nextBalance, paidMinor: invoice.paidMinor, creditedMinor: nextCredited,
              });

        await tx.update(salesInvoices).set({ creditedMinor: nextCredited, balanceDueMinor: nextBalance, status: nextStatus })
          .where(and(eq(salesInvoices.id, invoice.id), eq(salesInvoices.organizationId, organizationId)));
        await tx.insert(auditLogs).values({
          organizationId, actorId, eventType: 'post', entityType: 'sales_credit', entityId: scDoc.id,
          diffJson: {
            scNumber, against: invoice.invoiceNumber, creditMinor: built.totalCreditMinor.toString(),
            appliedToInvoice: appliedToInvoice.toString(), unappliedByUnit,
            sourceLines: built.prepared.map((line, index) => ({
              restockLotIds: lotIdsByLine.get(line.origLineId) ?? [],
              lineNo: index + 1, sourceLineId: line.origLineId, priorQtyScaled: line.priorQtyScaled.toString(),
            })),
          },
        });

        let refundVoucherNo: string | null = null;

        if (cashRefundMinor > 0n) {
          const refunded = await postSalesCreditCashRefundTx(tx, {
            organizationId, branchId, actorId, customerId: invoice.customerId, scDocId: scDoc.id, scNumber,
            invoiceNumber: invoice.invoiceNumber, creditDate: payload.creditDate, surplusByUnit, surplusMinor: cashRefundMinor,
            refundBankAccountCode: payload.refundBankAccountCode, notes: payload.notes,
          });

          refundVoucherNo = refunded.refundVoucherNo;
        }

        return {
          id: scDoc.id, creditNumber: scNumber, total: minorToNumber(built.totalCreditMinor),
          invoiceBalanceDue: minorToNumber(nextBalance), refundMode: effectiveRefundMode,
          cashRefunded: minorToNumber(cashRefundMinor), cashRefundMinor: cashRefundMinor.toString(), refundVoucherNo,
        };
      },
    });

    return { credit: result, replayed };
  });
}
