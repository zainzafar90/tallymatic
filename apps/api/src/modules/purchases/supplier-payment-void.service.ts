import { and, asc, eq, inArray } from 'drizzle-orm';
import {
  auditLogs, invoiceUnitSlices, receiptUnitAllocations, supplierBills,
  supplierPayments, suppliers, withTenantTx, type TezAccountDb,
} from '@tezaccount/db';
import type { VoidDocumentInput } from '@tezaccount/shared';
import { NotFoundError, StateConflictError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { todayIsoDate } from '../../infra/tenant-context.js';
import { assertNotClearedPdcSettlementTx } from '../banking/pdc-settlement.js';
import { reverseSubledgerJournalTx } from '../ledger/subledger-reversal.helper.js';
import { restoreAllocatedSlicesTx, reverseInterUnitClearingsTx } from '../ledger/subledger-void-clearing.helper.js';

export async function voidSupplierPayment(
  db: TezAccountDb,
  input: VoidDocumentInput & { organizationId: string; paymentId: string; actorId?: string; idempotencyKey?: string }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const voidDate = input.voidDate ?? todayIsoDate();
    const { result, replayed } = await runIdempotentTx(tx, {
      organizationId: input.organizationId,
      scope: 'void_supplier_payment',
      idempotencyKey: input.idempotencyKey,
      requestPayload: { paymentId: input.paymentId, voidDate, reason: input.reason },
      statusCode: 200,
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

        await assertNotClearedPdcSettlementTx(tx, input.organizationId, 'PDCP', pay.id);

        const allocs = await tx.select().from(receiptUnitAllocations)
          .where(and(eq(receiptUnitAllocations.organizationId, input.organizationId), eq(receiptUnitAllocations.settlementType, 'VP'), eq(receiptUnitAllocations.settlementId, pay.id)))
          .orderBy(asc(receiptUnitAllocations.documentId), asc(receiptUnitAllocations.businessUnitId));
        const byBill = new Map<string, { base: bigint; txn: bigint }>();

        for (const a of allocs) {
          const prev = byBill.get(a.documentId) ?? { base: 0n, txn: 0n };
          const txn = a.allocatedTxnMinor > 0n ? a.allocatedTxnMinor : a.allocatedAmountMinor;

          byBill.set(a.documentId, { base: prev.base + a.allocatedAmountMinor, txn: prev.txn + txn });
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

          const restored = byBill.get(b.id) ?? { base: 0n, txn: 0n };
          const nextPaid = b.paidMinor > restored.base ? b.paidMinor - restored.base : 0n;
          const nextBal = b.balanceDueMinor + restored.base;
          const nextPaidTxn = b.paidTxnMinor > restored.txn ? b.paidTxnMinor - restored.txn : 0n;
          const nextBalTxn = b.totalTxnMinor > 0n ? b.balanceDueTxnMinor + restored.txn : 0n;
          const nextStatus = nextPaid > 0n || nextBal < b.totalMinor ? 'partially_paid' : 'approved';

          await tx.update(supplierBills)
            .set({ paidMinor: nextPaid, balanceDueMinor: nextBal, paidTxnMinor: nextPaidTxn, balanceDueTxnMinor: nextBalTxn, status: nextStatus })
            .where(eq(supplierBills.id, b.id));
        }

        await reverseInterUnitClearingsTx(tx, {
          organizationId: input.organizationId, sourceEntityType: 'supplier_payment', sourceEntityId: pay.id,
          voidSourceType: 'supplier_payment_void', voidDate, reversalJournalId: rev?.id ?? null, voucherNo: pay.voucherNo,
        });
        await tx.update(supplierPayments)
          .set({ status: 'voided', unallocatedMinor: 0n, unallocatedTxnMinor: 0n, voidedByJournalId: rev?.id ?? null })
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
