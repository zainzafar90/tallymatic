import { and, asc, eq, ne } from 'drizzle-orm';
import {
  auditLogs, fixedAssets, inventoryCostLayers, invoiceUnitSlices, lettersOfCredit,
  stockLots, supplierBills, suppliers, withTenantTx, type TezAccountDb,
} from '@tezaccount/db';
import type { VoidDocumentInput } from '@tezaccount/shared';
import { DomainError, ForbiddenError, NotFoundError, StateConflictError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { todayIsoDate } from '../../infra/tenant-context.js';
import { landedCostLayersTx } from '../inventory/landed-cost-availability.js';
import { requireRestoredStockTx } from '../inventory/stock-restoration.js';
import { assertSettlementsReversedTx } from '../ledger/settlement-availability.js';
import { reverseSubledgerJournalTx } from '../ledger/subledger-reversal.helper.js';
import { lockOrderTx, reverseBillOrderTx } from './purchase-order-progress.js';

export { voidSupplierPayment } from './supplier-payment-void.service.js';

export async function voidSupplierBill(
  db: TezAccountDb,
  input: VoidDocumentInput & { organizationId: string; billId: string; actorId?: string; idempotencyKey?: string; canDeleteLinkedAssets?: boolean }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const voidDate = input.voidDate ?? todayIsoDate();
    const { result, replayed } = await runIdempotentTx(tx, {
      organizationId: input.organizationId, scope: 'void_supplier_bill', idempotencyKey: input.idempotencyKey,
      requestPayload: { billId: input.billId, voidDate, reason: input.reason }, statusCode: 200,
      execute: async () => {
        const [billMeta] = await tx.select({ supplierId: supplierBills.supplierId }).from(supplierBills)
          .where(and(eq(supplierBills.id, input.billId), eq(supplierBills.organizationId, input.organizationId))).limit(1);

        if (!billMeta) {
          throw new NotFoundError('Supplier bill not found');
        }

        /* Lock supplier before bill */
        await tx.select({ id: suppliers.id }).from(suppliers)
          .where(and(eq(suppliers.id, billMeta.supplierId), eq(suppliers.organizationId, input.organizationId))).for('no key update');
        const [bill] = await tx.select().from(supplierBills)
          .where(and(eq(supplierBills.id, input.billId), eq(supplierBills.organizationId, input.organizationId))).for('update');

        if (!bill) {
          throw new NotFoundError('Supplier bill not found');
        }

        if (bill.docType !== 'VI') {
          throw new DomainError('Only Supplier Bills (VI) can be voided via this endpoint', 400, 'INVALID_DOC_TYPE');
        }

        if (bill.status === 'voided') {
          throw new StateConflictError(`Supplier bill ${bill.billNumber} is already voided`);
        }

        if (bill.paidMinor > 0n || bill.balanceDueMinor !== bill.totalMinor) {
          throw new DomainError('Void linked supplier payments or credit notes before voiding this bill', 400, 'BILL_HAS_SETTLEMENTS');
        }

        await assertSettlementsReversedTx(tx, 'VI', bill.id, voidDate);

        const [linkedLc] = await tx.select({ id: lettersOfCredit.id }).from(lettersOfCredit)
          .where(and(eq(lettersOfCredit.organizationId, input.organizationId), eq(lettersOfCredit.linkedBillId, bill.id), ne(lettersOfCredit.status, 'cancelled'))).limit(1);

        if (linkedLc) {
          throw new StateConflictError('Cannot void a supplier bill linked to an active Letter of Credit', 'BILL_LINKED_TO_LC');
        }

        const linkedAssets = await tx.select().from(fixedAssets)
          .where(and(eq(fixedAssets.organizationId, input.organizationId), eq(fixedAssets.sourceBillId, bill.id))).for('update');

        if (linkedAssets.length > 0 && input.canDeleteLinkedAssets === false) {
          throw new ForbiddenError('Permission "asset_register:delete" is required to void a bill with linked fixed assets');
        }

        if (linkedAssets.some((a) => a.accumulatedDepMinor > 0n || a.status === 'disposed')) {
          throw new StateConflictError('Cannot void supplier bill linked to a depreciated or disposed fixed asset', 'BILL_ASSET_IN_USE');
        }

        if (linkedAssets.length > 0) {
          await tx.delete(fixedAssets).where(and(eq(fixedAssets.organizationId, input.organizationId), eq(fixedAssets.sourceBillId, bill.id)));
        }

        const order = bill.sourcePoId ? await lockOrderTx(tx, bill.sourcePoId, bill.supplierId) : null;
        const layers = await tx.select().from(inventoryCostLayers)
          .where(and(eq(inventoryCostLayers.organizationId, input.organizationId), eq(inventoryCostLayers.sourceType, 'VI'), eq(inventoryCostLayers.sourceId, bill.id)))
          .orderBy(asc(inventoryCostLayers.id)).for('update');

        for (const layer of layers) {
          if (Number(layer.qtyRemainingBase) < Number(layer.qtyInBase)) {
            throw new DomainError('Cannot void supplier bill because received stock has already been sold or consumed', 400, 'STOCK_ALREADY_CONSUMED');
          }
        }

        const layerIds = layers.map(layer => layer.id);

        await requireRestoredStockTx(tx, layerIds, voidDate);
        const charged = await landedCostLayersTx(tx, layerIds);

        if (layers.some(layer => layer.landedCostPerUnitMinor > 0n) || charged.size) {
          throw new DomainError('Cannot void supplier bill with allocated Landed Costs (LND)', 400, 'BILL_HAS_LANDED_COSTS');
        }

        for (const layer of layers) {
          await tx.update(inventoryCostLayers).set({ qtyRemainingBase: '0.0000', remainingCostMinor: 0n }).where(eq(inventoryCostLayers.id, layer.id));

          if (layer.lotId) {
            await tx.update(stockLots).set({ qtyRemainingBase: '0.0000' }).where(and(eq(stockLots.id, layer.lotId), eq(stockLots.organizationId, input.organizationId)));
          }
        }

        if (order) {
          await reverseBillOrderTx(tx, order, bill.id, layers);
        }

        const rev = await reverseSubledgerJournalTx(tx, {
          organizationId: input.organizationId, journalEntryId: bill.journalEntryId, reversalDate: voidDate, reason: input.reason, actorId: input.actorId,
        });

        await tx.update(invoiceUnitSlices).set({ remainingAmountMinor: 0n, remainingTxnMinor: 0n, updatedAt: new Date() })
          .where(and(eq(invoiceUnitSlices.organizationId, input.organizationId), eq(invoiceUnitSlices.documentType, 'VI'), eq(invoiceUnitSlices.documentId, bill.id)));
        await tx.update(supplierBills).set({ status: 'voided', balanceDueMinor: 0n, balanceDueTxnMinor: 0n, voidedByJournalId: rev?.id ?? null })
          .where(and(eq(supplierBills.id, bill.id), eq(supplierBills.organizationId, input.organizationId)));
        await tx.insert(auditLogs).values({
          organizationId: input.organizationId, actorId: input.actorId, eventType: 'void',
          entityType: 'supplier_bill', entityId: bill.id, diffJson: { billNumber: bill.billNumber, reversalVoucherNo: rev?.voucherNo, reason: input.reason },
        });

        return { billId: bill.id, billNumber: bill.billNumber, reversalVoucherNo: rev?.voucherNo ?? null };
      },
    });

    return { ...result, replayed };
  });
}
