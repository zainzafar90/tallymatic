import { and, asc, eq, gt, inArray, lte } from 'drizzle-orm';
import {
  auditLogs,
  businessUnits,
  customers,
  invoiceUnitSlices,
  receiptUnitAllocations,
  salesInvoices,
  salesReceipts,
  withTenantTx,
  type TezAccountDb,
} from '@tezaccount/db';
import { minorToNumber } from '@tezaccount/shared';
import { DomainError, NotFoundError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { resolveTenantDefaultsTx } from '../../infra/tenant-context.js';
import { nextDocumentNumberTx } from '../ledger/document-sequence.js';
import { postJournalInTx } from '../ledger/journal-writer.js';
import {
  buildAdvanceAllocationJournalLines,
  computeAdvanceRunWht,
} from './advance-allocation-journal.helper.js';
import { buildTranchePlan } from './tranche-plan.js';
import { applyPlannedSlicesTx } from './tranche-slice-writer.js';

export async function allocateReceiptAdvance(
  db: TezAccountDb,
  params: {
    organizationId: string;
    receiptId: string;
    allocationDate: string;
    allocationMode: 'pro_rata' | 'priority_waterfall';
    invoiceAllocations?: Array<{ invoiceId: string; amountMajor: string | number }>;
    actorId?: string;
    idempotencyKey?: string;
  }
) {
  return withTenantTx(db, params.organizationId, async (tx) => {
    const { result, replayed } = await runIdempotentTx(tx, {
      organizationId: params.organizationId,
      scope: 'sales_receipt_allocate',
      idempotencyKey: params.idempotencyKey,
      requestPayload: {
        receiptId: params.receiptId,
        allocationDate: params.allocationDate,
        allocationMode: params.allocationMode,
        invoiceAllocations: params.invoiceAllocations ?? null,
      },
      statusCode: 201,
      execute: async () => {
        const defaults = await resolveTenantDefaultsTx(tx, params.organizationId);
        const [rcpMeta] = await tx.select({ customerId: salesReceipts.customerId }).from(salesReceipts)
          .where(and(eq(salesReceipts.id, params.receiptId), eq(salesReceipts.organizationId, params.organizationId))).limit(1);

        if (!rcpMeta) {
          throw new NotFoundError('Active receipt not found');
        }

        /* Lock customer BEFORE locking receipt row to prevent refund/allocate deadlocks */
        await tx.select({ id: customers.id }).from(customers)
          .where(and(eq(customers.id, rcpMeta.customerId), eq(customers.organizationId, params.organizationId))).for('no key update');
        const [receipt] = await tx.select().from(salesReceipts)
          .where(and(eq(salesReceipts.id, params.receiptId), eq(salesReceipts.organizationId, params.organizationId))).for('update');

        if (!receipt || receipt.status === 'voided') {
          throw new NotFoundError('Active receipt not found');
        }

        if (params.allocationDate < receipt.receiptDate) {
          throw new DomainError('Allocation date cannot precede original receipt date', 400, 'INVALID_ALLOCATION_DATE');
        }

        if (receipt.unallocatedMinor <= 0n) {
          throw new DomainError('Receipt has no remaining unallocated advance balance', 400, 'NO_UNALLOCATED_BALANCE');
        }

        const requestedIds = params.invoiceAllocations?.map((item) => item.invoiceId) ?? [];
        const [unitRows, priorAllocs, targetInvoices] = await Promise.all([
          tx.select().from(businessUnits).where(eq(businessUnits.organizationId, params.organizationId)),
          tx
            .select({ allocated: receiptUnitAllocations.allocatedAmountMinor, cash: receiptUnitAllocations.cashAmountMinor })
            .from(receiptUnitAllocations)
            .where(
              and(
                eq(receiptUnitAllocations.organizationId, params.organizationId),
                eq(receiptUnitAllocations.settlementType, 'SR'),
                eq(receiptUnitAllocations.settlementId, receipt.id)
              )
            ),
          tx
            .select()
            .from(salesInvoices)
            .where(
              and(
                eq(salesInvoices.organizationId, params.organizationId),
                eq(salesInvoices.customerId, receipt.customerId),
                eq(salesInvoices.docType, 'SI'),
                inArray(salesInvoices.status, ['approved', 'partially_paid']),
                gt(salesInvoices.balanceDueMinor, 0n),
                requestedIds.length > 0 ? inArray(salesInvoices.id, requestedIds) : lte(salesInvoices.invoiceDate, params.allocationDate)
              )
            )
            .orderBy(asc(salesInvoices.invoiceDate), asc(salesInvoices.id))
            .for('update'),
        ]);

        if (targetInvoices.length === 0) {
          throw new DomainError('No open customer invoices available to settle', 400, 'NO_OPEN_INVOICES');
        }

        if (targetInvoices.some(invoice => invoice.invoiceDate > params.allocationDate)) {
          throw new DomainError('Allocation date cannot precede invoice date', 400, 'INVALID_ALLOCATION_DATE');
        }

        const unitById = new Map(unitRows.map((u) => [u.id, u]));
        const allSlices = await tx
          .select()
          .from(invoiceUnitSlices)
          .where(and(eq(invoiceUnitSlices.documentType, 'SI'), inArray(invoiceUnitSlices.documentId, targetInvoices.map((i) => i.id))))
          .orderBy(asc(invoiceUnitSlices.id))
          .for('update');
        const sliceMap = new Map<string, Array<typeof invoiceUnitSlices.$inferSelect>>();

        for (const sl of allSlices) {
          const list = sliceMap.get(sl.documentId) ?? [];

          list.push(sl);
          sliceMap.set(sl.documentId, list);
        }

        const { plans, unallocatedMinor } = await buildTranchePlan(tx, params.allocationDate, {
          targetInvoices,
          invoiceSlicesMap: sliceMap,
          unitById,
          totalSettledMinor: receipt.unallocatedMinor,
          allocationMode: params.allocationMode,
          invoiceAllocations: params.invoiceAllocations,
        });
        const appliedMinor = receipt.unallocatedMinor - unallocatedMinor;

        if (appliedMinor <= 0n) {
          throw new DomainError('Nothing allocated from receipt advance', 400, 'ZERO_ALLOCATION');
        }

        const priorAllocatedMinor = priorAllocs.reduce((sum, a) => sum + a.allocated, 0n);
        const priorCashMinor = priorAllocs.reduce((sum, a) => sum + (a.cash ?? a.allocated), 0n);
        const thisRunWhtMinor = computeAdvanceRunWht({
          receiptWhtMinor: receipt.whtAmountMinor,
          priorAllocatedMinor,
          priorCashMinor,
          appliedMinor,
          remainingUnallocatedMinor: unallocatedMinor,
        });
        const glLines = buildAdvanceAllocationJournalLines({
          voucherNo: receipt.voucherNo,
          allocationDate: params.allocationDate,
          customerId: receipt.customerId,
          appliedMinor,
          whtMinor: thisRunWhtMinor,
          plans,
        });
        const branchId = receipt.branchId ?? defaults.branchId;
        const jvNo = await nextDocumentNumberTx(tx, params.organizationId, branchId, 'JN', params.allocationDate);
        const journal = await postJournalInTx(tx, {
          organizationId: params.organizationId,
          branchId,
          actorId: params.actorId,
          voucherType: 'JN',
          voucherNo: jvNo,
          entryDate: params.allocationDate,
          reference: receipt.voucherNo,
          memo: `Apply advance ${receipt.voucherNo} to open invoices`,
          sourceEntityType: 'sales_receipt_allocation',
          sourceEntityId: receipt.id,
          lines: glLines,
        });

        await applyPlannedSlicesTx(tx, {
          organizationId: params.organizationId,
          paymentDate: params.allocationDate,
          paymentMode: receipt.paymentMode,
          allocationMode: params.allocationMode,
          bankAccountId: receipt.bankAccountId,
          preserveBankAccount: true,
          whtMinor: thisRunWhtMinor,
          unallocatedMinor: 0n, /* computeAdvanceRunWht already excluded the remaining advance. */
          receiptId: receipt.id,
          voucherNo: receipt.voucherNo,
          journalId: journal.id,
          plans,
          invoiceSlicesMap: sliceMap,
          unitById,
        });

        await tx
          .update(salesReceipts)
          .set({ unallocatedMinor })
          .where(and(eq(salesReceipts.id, receipt.id), eq(salesReceipts.organizationId, params.organizationId)));

        await tx.insert(auditLogs).values({
          organizationId: params.organizationId,
          actorId: params.actorId,
          eventType: 'update',
          entityType: 'sales_receipt',
          entityId: receipt.id,
          diffJson: { voucherNo: receipt.voucherNo, appliedMinor: appliedMinor.toString(), remainingMinor: unallocatedMinor.toString() },
        });

        return {
          receiptId: receipt.id,
          voucherNo: receipt.voucherNo,
          appliedAmount: minorToNumber(appliedMinor),
          remainingAdvance: minorToNumber(unallocatedMinor),
        };
      },
    });

    return { allocation: result, replayed };
  });
}
