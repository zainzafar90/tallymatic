import { and, eq } from 'drizzle-orm';
import { transitionInvoiceSettlement } from '@tallymatic/accounting-core';
import {
  auditLogs,
  customers,
  inventoryCostLayers,
  invoiceUnitSlices,
  salesInvoiceLines,
  salesInvoices,
  stockLots,
  withTenantTx,
  type TallymaticDb,
} from '@tallymatic/db';
import { minorToNumber, type CreateSalesCreditInput } from '@tallymatic/shared';
import { DomainError, NotFoundError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { resolveTenantDefaultsTx } from '../../infra/tenant-context.js';
import { nextDocumentNumberTx } from '../ledger/document-sequence.js';
import { postJournalInTx } from '../ledger/journal-writer.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';
import { prepareSalesCreditLinesTx } from './sales-credit-lines.helper.js';

export async function createSalesCreditNote(
  db: TallymaticDb,
  input: CreateSalesCreditInput & { organizationId: string; actorId?: string; idempotencyKey?: string }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const { organizationId, actorId, idempotencyKey, ...payload } = input;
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
        await tx.select({ id: customers.id }).from(customers)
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
          organizationId, invoiceId: invoice.id, invoiceNumber: invoice.invoiceNumber, restockType: payload.restockType, reqLines: payload.lines,
        });

        let appliedToInvoice = 0n;
        const unappliedByUnit: Record<string, string> = {};

        for (const [unitId, amount] of built.creditByUnit.entries()) {
          /* Always credit 230201 Debtors; over-balance returns become real customer ledger credit */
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
            unappliedByUnit[unitId] = (amount - sliceCredit).toString();
          }
        }

        const branchId = invoice.branchId ?? defaults.branchId;
        const scNumber = await nextDocumentNumberTx(tx, organizationId, branchId, 'SC', payload.creditDate);
        const [scDoc] = await tx.insert(salesInvoices).values({
          organizationId, branchId, docType: 'SC', invoiceNumber: scNumber, customerId: invoice.customerId,
          invoiceDate: payload.creditDate, dueDate: payload.creditDate, subtotalMinor: built.totalSubMinor,
          taxMinor: built.totalTaxMinor, totalMinor: built.totalCreditMinor, paidMinor: built.totalCreditMinor,
          creditedMinor: appliedToInvoice, balanceDueMinor: 0n, status: 'paid', reference: invoice.invoiceNumber, notes: payload.notes ?? null,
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

        /* Persist itemized SC lines so PDF and detail endpoints render returned SKUs */
        await tx.insert(salesInvoiceLines).values(
          built.prepared.map((item, idx) => {
            const qtyStr = (Number(item.reqQtyScaled) / 10_000).toFixed(4);
            const whId = payload.restockType === 'quarantine_claim'
              ? defaults.quarantineWarehouseId
              : (item.warehouseId ?? defaults.mainWarehouseId);

            return {
              organizationId, invoiceId: scDoc.id, lineNo: idx + 1, productId: item.productId,
              businessUnitId: item.businessUnitId, warehouseId: whId,
              uomId: item.uomId, qtyUom: qtyStr, qtyBase: qtyStr, unitPriceMinor: item.unitPriceMinor,
              discountBps: item.discountBps, discountMinor: 0n, taxBps: item.taxBps, taxMinor: item.lineTaxMinor,
              lineTotalMinor: item.lineCreditMinor,
            };
          })
        );

        for (const item of built.prepared) {
          await tx.update(salesInvoiceLines).set({ creditedQtyBase: item.nextCreditedQtyBase })
            .where(and(eq(salesInvoiceLines.id, item.origLineId), eq(salesInvoiceLines.organizationId, organizationId)));

          if (item.isStockItem && item.restockBuckets.length > 0) {
            const whId = payload.restockType === 'quarantine_claim' ? defaults.quarantineWarehouseId : (item.warehouseId ?? defaults.mainWarehouseId);

            for (let bIdx = 0; bIdx < item.restockBuckets.length; bIdx++) {
              const bucket = item.restockBuckets[bIdx];

              if (!bucket || bucket.qtyScaled <= 0n) {
                continue;
              }

              const qtyStr = (Number(bucket.qtyScaled) / 10_000).toFixed(4);
              const lotSuffix = item.restockBuckets.length > 1 ? `-${bIdx + 1}` : '';
              const [lot] = await tx.insert(stockLots).values({
                organizationId, productId: item.productId, warehouseId: whId, supplierId: bucket.supplierId,
                lotCode: `${scNumber}-${item.productCode}${lotSuffix}`, receivedDate: payload.creditDate,
                mfgDate: bucket.mfgDate, shelfExpiryDate: bucket.shelfExpiryDate,
                supplierWarrantyUntil: bucket.supplierWarrantyUntil,
                sourceDocType: 'SC', sourceDocId: scDoc.id, qtyReceivedBase: qtyStr, qtyRemainingBase: qtyStr,
              }).returning();

              await tx.insert(inventoryCostLayers).values({
                organizationId, warehouseId: whId, productId: item.productId, lotId: lot?.id ?? null,
                sourceType: 'SC', sourceId: scDoc.id, layerDate: payload.creditDate, qtyInBase: qtyStr,
                qtyRemainingBase: qtyStr, unitCostMinor: bucket.unitCostMinor, remainingCostMinor: bucket.costMinor,
              });
            }
          }
        }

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
          diffJson: { scNumber, against: invoice.invoiceNumber, creditMinor: built.totalCreditMinor.toString(), appliedToInvoice: appliedToInvoice.toString(), unappliedByUnit },
        });

        return { id: scDoc.id, creditNumber: scNumber, total: minorToNumber(built.totalCreditMinor), invoiceBalanceDue: minorToNumber(nextBalance) };
      },
    });

    return { credit: result, replayed };
  });
}
