import { and, asc, eq, inArray } from 'drizzle-orm';
import {
  auditLogs, customers, invoiceUnitSlices, journalEntries,
  receiptUnitAllocations, salesInvoices, salesReceipts, withTenantTx, type TezAccountDb,
} from '@tezaccount/db';
import type { VoidDocumentInput } from '@tezaccount/shared';
import { NotFoundError, StateConflictError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { todayIsoDate } from '../../infra/tenant-context.js';
import { assertNotClearedPdcSettlementTx } from '../banking/pdc-settlement.js';
import { reverseLinkedJournalsTx, reverseSubledgerJournalTx } from '../ledger/subledger-reversal.helper.js';
import { restoreAllocatedSlicesTx, reverseInterUnitClearingsTx } from '../ledger/subledger-void-clearing.helper.js';
import { salesInvoiceLines } from '@tezaccount/db';

export async function voidSalesReceipt(
  db: TezAccountDb,
  input: VoidDocumentInput & { organizationId: string; receiptId: string; actorId?: string; idempotencyKey?: string }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const voidDate = input.voidDate ?? todayIsoDate();
    const { result, replayed } = await runIdempotentTx(tx, {
      organizationId: input.organizationId, scope: 'void_sales_receipt', idempotencyKey: input.idempotencyKey,
      requestPayload: { receiptId: input.receiptId, voidDate, reason: input.reason }, statusCode: 200,
      execute: async () => {
        const [rcpMeta] = await tx.select({ customerId: salesReceipts.customerId }).from(salesReceipts)
          .where(and(eq(salesReceipts.id, input.receiptId), eq(salesReceipts.organizationId, input.organizationId))).limit(1);

        if (!rcpMeta) {
          throw new NotFoundError('Sales receipt not found');
        }

        /* Lock customer -> receipt -> invoices -> slices to eliminate deadlocks */
        await tx.select({ id: customers.id }).from(customers)
          .where(and(eq(customers.id, rcpMeta.customerId), eq(customers.organizationId, input.organizationId))).for('no key update');
        const [rcp] = await tx.select().from(salesReceipts)
          .where(and(eq(salesReceipts.id, input.receiptId), eq(salesReceipts.organizationId, input.organizationId))).for('update');

        if (!rcp) {
          throw new NotFoundError('Sales receipt not found');
        }

        if (rcp.status === 'voided') {
          throw new StateConflictError(`Receipt ${rcp.voucherNo} is already voided`);
        }

        await assertNotClearedPdcSettlementTx(tx, input.organizationId, 'PDCR', rcp.id);

        const [[priorRsr], [consumedByRefund]] = await Promise.all([
          tx.select({ id: journalEntries.id }).from(journalEntries).where(and(eq(journalEntries.organizationId, input.organizationId), eq(journalEntries.voucherType, 'RSR'), eq(journalEntries.status, 'posted'), eq(journalEntries.sourceEntityId, rcp.id))).limit(1),
          tx.select({ id: auditLogs.id }).from(auditLogs).where(and(eq(auditLogs.organizationId, input.organizationId), eq(auditLogs.entityType, 'sales_receipt'), eq(auditLogs.entityId, rcp.id), eq(auditLogs.eventType, 'refund_consume'))).limit(1),
        ]);

        if (priorRsr || consumedByRefund) {
          throw new StateConflictError('Cannot void a receipt that has posted or consumed customer refunds', 'RECEIPT_HAS_REFUNDS');
        }

        const allocs = await tx.select().from(receiptUnitAllocations)
          .where(and(eq(receiptUnitAllocations.organizationId, input.organizationId), eq(receiptUnitAllocations.settlementType, 'SR'), eq(receiptUnitAllocations.settlementId, rcp.id)))
          .orderBy(asc(receiptUnitAllocations.documentId), asc(receiptUnitAllocations.businessUnitId));
        const byInv = new Map<string, bigint>();

        for (const a of allocs) {
          byInv.set(a.documentId, (byInv.get(a.documentId) ?? 0n) + a.allocatedAmountMinor);
        }

        const invIds = [...byInv.keys()].sort();
        const invRows = invIds.length > 0
          ? await tx.select().from(salesInvoices).where(and(eq(salesInvoices.organizationId, input.organizationId), inArray(salesInvoices.id, invIds))).orderBy(asc(salesInvoices.id)).for('update')
          : [];
        const creditedLines = invIds.length > 0
          ? await tx.select({ creditedQtyBase: salesInvoiceLines.creditedQtyBase }).from(salesInvoiceLines)
              .where(and(eq(salesInvoiceLines.organizationId, input.organizationId), inArray(salesInvoiceLines.invoiceId, invIds)))
          : [];

        if (creditedLines.some((l) => Number(l.creditedQtyBase) > 0)) {
          throw new StateConflictError('Cannot void receipt allocated to an invoice with posted Sales Credit Notes (SC)', 'INVOICE_HAS_CREDIT_NOTES');
        }

        const sliceRows = invIds.length > 0
          ? await tx.select().from(invoiceUnitSlices).where(and(eq(invoiceUnitSlices.organizationId, input.organizationId), eq(invoiceUnitSlices.documentType, 'SI'), inArray(invoiceUnitSlices.documentId, invIds))).orderBy(asc(invoiceUnitSlices.id)).for('update')
          : [];

        const rev = await reverseSubledgerJournalTx(tx, {
          organizationId: input.organizationId, journalEntryId: rcp.journalEntryId, reversalDate: voidDate, reason: input.reason, actorId: input.actorId,
        });

        await reverseLinkedJournalsTx(tx, {
          organizationId: input.organizationId, sourceEntityType: 'sales_receipt_allocation', sourceEntityId: rcp.id, reversalDate: voidDate, reason: input.reason, actorId: input.actorId,
        });

        await restoreAllocatedSlicesTx(tx, allocs, sliceRows);

        for (const inv of invRows) {
          if (inv.status === 'voided') {
            continue;
          }

          const restored = byInv.get(inv.id) ?? 0n;
          const nextPaid = inv.paidMinor > restored ? inv.paidMinor - restored : 0n;
          const nextBal = inv.balanceDueMinor + restored;
          const nextStatus = nextPaid > 0n || inv.creditedMinor > 0n ? 'partially_paid' : 'approved';

          await tx.update(salesInvoices).set({ paidMinor: nextPaid, balanceDueMinor: nextBal, status: nextStatus }).where(eq(salesInvoices.id, inv.id));
        }

        await reverseInterUnitClearingsTx(tx, {
          organizationId: input.organizationId, sourceEntityType: 'sales_receipt', sourceEntityId: rcp.id,
          voidSourceType: 'sales_receipt_void', voidDate, reversalJournalId: rev?.id ?? null, voucherNo: rcp.voucherNo,
        });
        await tx.update(salesReceipts).set({ status: 'voided', unallocatedMinor: 0n, voidedByJournalId: rev?.id ?? null })
          .where(and(eq(salesReceipts.id, rcp.id), eq(salesReceipts.organizationId, input.organizationId)));
        await tx.insert(auditLogs).values({ organizationId: input.organizationId, actorId: input.actorId, eventType: 'void', entityType: 'sales_receipt', entityId: rcp.id, diffJson: { voucherNo: rcp.voucherNo, reversalVoucherNo: rev?.voucherNo, reason: input.reason } });

        return { receiptId: rcp.id, voucherNo: rcp.voucherNo, reversalVoucherNo: rev?.voucherNo ?? null };
      },
    });

    return { ...result, replayed };
  });
}
