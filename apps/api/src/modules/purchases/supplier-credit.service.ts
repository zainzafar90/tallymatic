import { and, eq } from 'drizzle-orm';
import {
  auditLogs,
  businessUnits,
  costLayerConsumptions,
  products,
  supplierBills,
  suppliers,
  withTenantTx,
  type TezAccountDb,
} from '@tezaccount/db';
import { mulBps, pctToBps, type CreateSupplierCreditInput } from '@tezaccount/shared';
import { DomainError, NotFoundError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { resolveTenantDefaultsTx } from '../../infra/tenant-context.js';
import { resolveOrgBaseCurrencyTx } from '../fx/fx-context.helper.js';
import { consumeInventoryTx } from '../inventory/lot-consumption.js';
import { nextDocumentNumberTx } from '../ledger/document-sequence.js';
import { postJournalInTx } from '../ledger/journal-writer.js';
import {
  persistSupplierBillCreditTx,
  planCreditAgainstSupplierBillTx,
} from './supplier-bill-reconcile.js';
import { stockCostByUnitTx } from './receipt-lot-units.js';
import { requireSupplierCostTx, returnableLotsTx } from './supplier-credit-stock.js';
import { buildSupplierCreditJournalLines } from './supplier-payment-journal.js';

export interface CreateSupplierCreditCommand extends CreateSupplierCreditInput {
  organizationId: string;
  actorId?: string;
  idempotencyKey?: string;
}

export async function createSupplierCredit(db: TezAccountDb, input: CreateSupplierCreditCommand) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const { organizationId, actorId, idempotencyKey, ...payload } = input;
    const { result, replayed } = await runIdempotentTx(tx, {
      organizationId,
      scope: 'POST:/api/purchases/credits',
      idempotencyKey,
      requestPayload: payload,
      statusCode: 201,
      execute: async () => {
        const [defaults, { baseCurrency }] = await Promise.all([
          resolveTenantDefaultsTx(tx, organizationId),
          resolveOrgBaseCurrencyTx(tx, organizationId),
        ]);
        /* Lock supplier before stock and bills */
        const [supplier] = await tx
          .select()
          .from(suppliers)
          .where(and(eq(suppliers.id, payload.supplierId), eq(suppliers.organizationId, organizationId)))
          .for('no key update');
        const [[product], unitRows] = await Promise.all([
          tx
            .select()
            .from(products)
            .where(and(eq(products.id, payload.productId), eq(products.organizationId, organizationId)))
            .limit(1),
          tx.select().from(businessUnits).where(eq(businessUnits.organizationId, organizationId)),
        ]);

        if (!supplier || !product) {
          throw new NotFoundError('Supplier or product not found');
        }

        const unitId =
          payload.businessUnitId ??
          product.defaultBusinessUnitId ??
          unitRows.find((u) => u.isDefault)?.id ??
          unitRows[0]?.id;

        if (!unitId) {
          throw new DomainError('No business unit configured', 400, 'NO_BUSINESS_UNIT');
        }

        const lotLimits = payload.billId ? await returnableLotsTx(tx, payload.billId, product.id) : undefined;
        const { consumed } = await consumeInventoryTx(tx, {
          issueDate: payload.creditDate,
          productId: product.id,
          warehouseId: defaults.mainWarehouseId,
          qty: payload.qty,
          method: 'fifo',
          pinnedLotId: payload.lotId,
          lotLimits,
          supplierId: supplier.id,
        });

        await requireSupplierCostTx(tx, consumed.splits.map(split => split.layerId));
        const stockByUnit = await stockCostByUnitTx(tx, consumed.splits, unitId);
        const subtotalMinor = consumed.totalCostMinor;
        const taxMinor = payload.taxRatePct > 0 ? mulBps(subtotalMinor, pctToBps(payload.taxRatePct)) : 0n;
        const totalMinor = subtotalMinor + taxMinor;

        if (totalMinor <= 0n) {
          throw new DomainError('Supplier credit amount must be positive', 400, 'INVALID_CREDIT_AMOUNT');
        }

        const billPlan = payload.billId
          ? await planCreditAgainstSupplierBillTx(tx, {
              creditDate: payload.creditDate,
              billId: payload.billId,
              supplierId: supplier.id,
              unitId,
              totalMinor,
              baseCurrency,
            })
          : null;
        const unappliedMinor = billPlan ? billPlan.unappliedMinor : totalMinor;
        const voucherNo = await nextDocumentNumberTx(tx, organizationId, defaults.branchId, 'VC');
        const journal = await postJournalInTx(tx, {
          organizationId,
          branchId: defaults.branchId,
          actorId,
          voucherType: 'VC',
          voucherNo,
          entryDate: payload.creditDate,
          reference: voucherNo,
          memo: `Supplier Credit ${voucherNo}: ${payload.reason}`,
          lines: buildSupplierCreditJournalLines({
            voucherNo,
            supplierId: supplier.id,
            supplierName: supplier.businessName,
            productId: product.id,
            productName: product.name,
            unitId,
            stockByUnit,
            taxMinor,
            totalMinor,
            billPlan,
          }),
        });

        const [creditDoc] = await tx
          .insert(supplierBills)
          .values({
            organizationId,
            branchId: defaults.branchId,
            docType: 'VC',
            billNumber: voucherNo,
            supplierId: supplier.id,
            billDate: payload.creditDate,
            dueDate: payload.creditDate,
            currencyCode: baseCurrency,
            exchangeRate: '1.00000000',
            subtotalTxnMinor: subtotalMinor,
            taxTxnMinor: taxMinor,
            totalTxnMinor: totalMinor,
            paidTxnMinor: totalMinor - unappliedMinor,
            balanceDueTxnMinor: unappliedMinor,
            subtotalMinor,
            taxMinor,
            totalMinor,
            paidMinor: totalMinor - unappliedMinor,
            balanceDueMinor: unappliedMinor,
            status: unappliedMinor > 0n ? 'approved' : 'paid',
            journalEntryId: journal.id,
          })
          .returning();

        if (!creditDoc) {
          throw new DomainError('Failed to persist supplier credit', 500, 'SUPPLIER_CREDIT_FAILED');
        }

        await tx.insert(costLayerConsumptions).values(
          consumed.splits.map((split) => ({
            organizationId,
            costLayerId: split.layerId,
            consumerType: 'VC' as const,
            consumerId: creditDoc.id,
            qtyConsumedBase: String(split.qtyConsumed),
            unitTotalCostMinor: split.unitTotalCostMinor,
            totalCostMinor: split.totalCostMinor,
            journalEntryId: journal.id,
          }))
        );

        if (billPlan) {
          await persistSupplierBillCreditTx(tx, billPlan, {
            organizationId,
            creditDate: payload.creditDate,
            creditId: creditDoc.id,
            voucherNo,
            journalId: journal.id,
            unitId,
          });
        }

        await tx.insert(auditLogs).values({
          organizationId,
          actorId,
          eventType: 'post',
          entityType: 'supplier_credit',
          entityId: creditDoc.id,
          diffJson: { voucherNo, totalMinor: totalMinor.toString(), reason: payload.reason },
        });

        return { id: creditDoc.id, voucherNo, totalMinor: totalMinor.toString() };
      },
    });

    return { credit: result, replayed };
  });
}
