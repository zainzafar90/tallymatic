import { and, asc, eq, inArray, ne } from 'drizzle-orm';
import {
  auditLogs, inventoryCostLayers, invoiceUnitSlices, lettersOfCredit, purchaseOrderLines,
  purchaseOrders, receiptUnitAllocations, stockLots, supplierBills, supplierPayments,
  suppliers, withTenantTx, type TallymaticDb,
} from '@tallymatic/db';
import type { VoidDocumentInput } from '@tallymatic/shared';
import { DomainError, NotFoundError, StateConflictError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { todayIsoDate } from '../../infra/tenant-context.js';
import { reverseSubledgerJournalTx } from '../ledger/subledger-reversal.helper.js';
import { restoreAllocatedSlicesTx, reverseInterUnitClearingsTx } from '../ledger/subledger-void-clearing.helper.js';

export async function voidSupplierBill(
  db: TallymaticDb,
  input: VoidDocumentInput & { organizationId: string; billId: string; actorId?: string; idempotencyKey?: string }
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

        const [linkedLc] = await tx.select({ id: lettersOfCredit.id }).from(lettersOfCredit)
          .where(and(eq(lettersOfCredit.organizationId, input.organizationId), eq(lettersOfCredit.linkedBillId, bill.id), ne(lettersOfCredit.status, 'cancelled'))).limit(1);

        if (linkedLc) {
          throw new StateConflictError('Cannot void a supplier bill linked to an active Letter of Credit', 'BILL_LINKED_TO_LC');
        }

        const layers = await tx.select().from(inventoryCostLayers)
          .where(and(eq(inventoryCostLayers.organizationId, input.organizationId), eq(inventoryCostLayers.sourceType, 'VI'), eq(inventoryCostLayers.sourceId, bill.id)))
          .orderBy(asc(inventoryCostLayers.id)).for('update');

        for (const layer of layers) {
          if (Number(layer.qtyRemainingBase) < Number(layer.qtyInBase)) {
            throw new DomainError('Cannot void supplier bill because received stock has already been sold or consumed', 400, 'STOCK_ALREADY_CONSUMED');
          }

          if (layer.landedCostPerUnitMinor > 0n) {
            throw new DomainError('Cannot void supplier bill with allocated Landed Costs (LND)', 400, 'BILL_HAS_LANDED_COSTS');
          }
        }

        for (const layer of layers) {
          await tx.update(inventoryCostLayers).set({ qtyRemainingBase: '0.0000', remainingCostMinor: 0n }).where(eq(inventoryCostLayers.id, layer.id));

          if (layer.lotId) {
            await tx.update(stockLots).set({ qtyRemainingBase: '0.0000' }).where(and(eq(stockLots.id, layer.lotId), eq(stockLots.organizationId, input.organizationId)));
          }
        }

        if (bill.sourcePoId) {
          const [po] = await tx.select().from(purchaseOrders).where(and(eq(purchaseOrders.id, bill.sourcePoId), eq(purchaseOrders.organizationId, input.organizationId))).for('update');

          if (po) {
            const poLines = await tx.select().from(purchaseOrderLines).where(and(eq(purchaseOrderLines.purchaseOrderId, po.id), eq(purchaseOrderLines.organizationId, input.organizationId))).for('update');
            const qtyByProd = new Map<string, number>();

            for (const l of layers) {
              qtyByProd.set(l.productId, (qtyByProd.get(l.productId) ?? 0) + Number(l.qtyInBase));
            }

            let anyBilled = false;

            for (const pl of poLines) {
              const sub = qtyByProd.get(pl.productId) ?? 0;
              const nextRec = Math.max(0, Number(pl.qtyReceivedBase) - sub);
              const nextBilled = Math.max(0, Number(pl.qtyBilledBase) - sub);

              if (nextBilled > 0) {
                anyBilled = true;
              }

              await tx.update(purchaseOrderLines).set({ qtyReceivedBase: nextRec.toFixed(4), qtyBilledBase: nextBilled.toFixed(4) }).where(eq(purchaseOrderLines.id, pl.id));
            }

            await tx.update(purchaseOrders).set({ status: anyBilled ? 'partially_fulfilled' : 'approved' }).where(eq(purchaseOrders.id, po.id));
          }
        }

        const rev = await reverseSubledgerJournalTx(tx, {
          organizationId: input.organizationId, journalEntryId: bill.journalEntryId, reversalDate: voidDate, reason: input.reason, actorId: input.actorId,
        });

        await tx.update(invoiceUnitSlices).set({ remainingAmountMinor: 0n, updatedAt: new Date() })
          .where(and(eq(invoiceUnitSlices.organizationId, input.organizationId), eq(invoiceUnitSlices.documentType, 'VI'), eq(invoiceUnitSlices.documentId, bill.id)));
        await tx.update(supplierBills).set({ status: 'voided', balanceDueMinor: 0n, voidedByJournalId: rev?.id ?? null })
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

export async function voidSupplierPayment(
  db: TallymaticDb,
  input: VoidDocumentInput & { organizationId: string; paymentId: string; actorId?: string; idempotencyKey?: string }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const voidDate = input.voidDate ?? todayIsoDate();
    const { result, replayed } = await runIdempotentTx(tx, {
      organizationId: input.organizationId, scope: 'void_supplier_payment', idempotencyKey: input.idempotencyKey,
      requestPayload: { paymentId: input.paymentId, voidDate, reason: input.reason }, statusCode: 200,
      execute: async () => {
        const [payMeta] = await tx.select({ supplierId: supplierPayments.supplierId }).from(supplierPayments)
          .where(and(eq(supplierPayments.id, input.paymentId), eq(supplierPayments.organizationId, input.organizationId))).limit(1);

        if (!payMeta) {
          throw new NotFoundError('Supplier payment not found');
        }

        /* Lock supplier -> payment -> bills -> slices */
        await tx.select({ id: suppliers.id }).from(suppliers)
          .where(and(eq(suppliers.id, payMeta.supplierId), eq(suppliers.organizationId, input.organizationId))).for('no key update');
        const [pay] = await tx.select().from(supplierPayments)
          .where(and(eq(supplierPayments.id, input.paymentId), eq(supplierPayments.organizationId, input.organizationId))).for('update');

        if (!pay) {
          throw new NotFoundError('Supplier payment not found');
        }

        if (pay.status === 'voided') {
          throw new StateConflictError(`Supplier payment ${pay.voucherNo} is already voided`);
        }

        const allocs = await tx.select().from(receiptUnitAllocations)
          .where(and(eq(receiptUnitAllocations.organizationId, input.organizationId), eq(receiptUnitAllocations.settlementType, 'VP'), eq(receiptUnitAllocations.settlementId, pay.id)))
          .orderBy(asc(receiptUnitAllocations.documentId), asc(receiptUnitAllocations.businessUnitId));
        const byBill = new Map<string, bigint>();

        for (const a of allocs) {
          byBill.set(a.documentId, (byBill.get(a.documentId) ?? 0n) + a.allocatedAmountMinor);
        }

        const billIds = [...byBill.keys()].sort();
        const billRows = billIds.length > 0
          ? await tx.select().from(supplierBills).where(and(eq(supplierBills.organizationId, input.organizationId), inArray(supplierBills.id, billIds))).orderBy(asc(supplierBills.id)).for('update')
          : [];
        const sliceRows = billIds.length > 0
          ? await tx.select().from(invoiceUnitSlices).where(and(eq(invoiceUnitSlices.organizationId, input.organizationId), eq(invoiceUnitSlices.documentType, 'VI'), inArray(invoiceUnitSlices.documentId, billIds))).orderBy(asc(invoiceUnitSlices.id)).for('update')
          : [];

        const rev = await reverseSubledgerJournalTx(tx, {
          organizationId: input.organizationId, journalEntryId: pay.journalEntryId, reversalDate: voidDate, reason: input.reason, actorId: input.actorId,
        });

        await restoreAllocatedSlicesTx(tx, allocs, sliceRows);

        for (const b of billRows) {
          if (b.status === 'voided') {
            continue;
          }

          const restored = byBill.get(b.id) ?? 0n;
          const nextPaid = b.paidMinor > restored ? b.paidMinor - restored : 0n;
          const nextBal = b.balanceDueMinor + restored;
          const nextStatus = nextPaid > 0n || nextBal < b.totalMinor ? 'partially_paid' : 'approved';

          await tx.update(supplierBills).set({ paidMinor: nextPaid, balanceDueMinor: nextBal, status: nextStatus }).where(eq(supplierBills.id, b.id));
        }

        await reverseInterUnitClearingsTx(tx, {
          organizationId: input.organizationId, sourceEntityType: 'supplier_payment', sourceEntityId: pay.id,
          voidSourceType: 'supplier_payment_void', voidDate, reversalJournalId: rev?.id ?? null, voucherNo: pay.voucherNo,
        });

        await tx.update(supplierPayments).set({ status: 'voided', unallocatedMinor: 0n, voidedByJournalId: rev?.id ?? null })
          .where(and(eq(supplierPayments.id, pay.id), eq(supplierPayments.organizationId, input.organizationId)));
        await tx.insert(auditLogs).values({
          organizationId: input.organizationId, actorId: input.actorId, eventType: 'void',
          entityType: 'supplier_payment', entityId: pay.id, diffJson: { voucherNo: pay.voucherNo, reversalVoucherNo: rev?.voucherNo, reason: input.reason },
        });

        return { paymentId: pay.id, voucherNo: pay.voucherNo, reversalVoucherNo: rev?.voucherNo ?? null };
      },
    });

    return { ...result, replayed };
  });
}
