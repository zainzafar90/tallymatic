import { and, eq } from 'drizzle-orm';
import { transitionInvoiceSettlement } from '@tezaccount/accounting-core';
import {
  interUnitClearingEntries,
  invoiceUnitSlices,
  receiptUnitAllocations,
  salesInvoices,
  type businessUnits,
  type TezAccountTx,
} from '@tezaccount/db';
import { StateConflictError } from '../../infra/errors.js';
import { assertSettlementAvailableTx } from '../ledger/settlement-availability.js';
import type { PlannedInvoiceAllocation } from './tranche-plan.js';
import { allocateSettlementWht } from './tranche-journal.js';

export interface ApplyTrancheSlicesParams {
  organizationId: string;
  paymentDate: string;
  paymentMode?: string;
  allocationMode: string;
  bankAccountId: string;
  preserveBankAccount?: boolean;
  whtMinor: bigint;
  unallocatedMinor: bigint;
  receiptId: string;
  voucherNo: string;
  journalId: string;
  plans: PlannedInvoiceAllocation[];
  invoiceSlicesMap: Map<string, Array<typeof invoiceUnitSlices.$inferSelect>>;
  unitById: Map<string, typeof businessUnits.$inferSelect>;
}

export async function applyPlannedSlicesTx(
  tx: TezAccountTx,
  params: ApplyTrancheSlicesParams
): Promise<void> {
  const flatAllocs = params.plans.flatMap((plan) =>
    plan.allocation.allocations
      .filter((alloc) => alloc.allocatedMinor > 0n)
      .map((alloc) => ({ invoiceId: plan.invoice.id, invoiceNumber: plan.invoice.invoiceNumber, alloc }))
  );
  const whtShares = allocateSettlementWht(
    flatAllocs.map((item) => item.alloc.allocatedMinor),
    params.whtMinor,
    params.unallocatedMinor
  );
  let allocCursor = 0;

  for (const plan of params.plans) {
    const rawSlices = params.invoiceSlicesMap.get(plan.invoice.id) ?? [];

    for (const updated of plan.allocation.updatedSlices) {
      const dbSlice = rawSlices.find((row) => row.businessUnitId === updated.businessUnitId);

      if (!dbSlice) {
        continue;
      }

      await tx
        .update(invoiceUnitSlices)
        .set({
          paidAmountMinor: updated.paidAmountMinor,
          remainingAmountMinor: updated.remainingAmountMinor,
          paidTxnMinor: dbSlice.originalTxnMinor > 0n ? updated.paidAmountMinor : undefined,
          remainingTxnMinor: dbSlice.originalTxnMinor > 0n ? updated.remainingAmountMinor : undefined,
          updatedAt: new Date(),
        })
        .where(eq(invoiceUnitSlices.id, dbSlice.id));
    }

    const nextPaid = plan.invoice.paidMinor + plan.allocation.appliedMinor;
    const nextBal = plan.invoice.balanceDueMinor - plan.allocation.appliedMinor;
    const nextStatus = transitionInvoiceSettlement(plan.invoice.status, {
      balanceDueMinor: nextBal,
      paidMinor: nextPaid,
      creditedMinor: plan.invoice.creditedMinor,
    });
    const updatedInv = await tx
      .update(salesInvoices)
      .set({ paidMinor: nextPaid, balanceDueMinor: nextBal, status: nextStatus })
      .where(and(eq(salesInvoices.id, plan.invoice.id), eq(salesInvoices.status, plan.invoice.status)))
      .returning({ id: salesInvoices.id });

    if (updatedInv.length === 0) {
      throw new StateConflictError(`Concurrent state update on invoice ${plan.invoice.invoiceNumber}`);
    }

    for (const alloc of plan.allocation.allocations) {
      if (alloc.allocatedMinor <= 0n) {
        continue;
      }

      const unitWht = whtShares[allocCursor] ?? 0n;
      const unitCash = alloc.allocatedMinor - unitWht;
      const unit = params.unitById.get(alloc.businessUnitId);
      const useDirectCashbox =
        !params.preserveBankAccount && (params.paymentMode ?? 'cash') === 'cash' && Boolean(unit?.defaultCashAccountId);
      const effectiveCashAccountId = useDirectCashbox && unit?.defaultCashAccountId
        ? unit.defaultCashAccountId
        : params.bankAccountId;

      allocCursor += 1;

      await tx.insert(receiptUnitAllocations).values({
        organizationId: params.organizationId,
        settlementType: 'SR',
        settlementId: params.receiptId,
        documentId: plan.invoice.id,
        businessUnitId: alloc.businessUnitId,
        allocationMode: params.preserveBankAccount
          ? `${params.allocationMode}@${params.paymentDate}`
          : params.allocationMode,
        allocatedAmountMinor: alloc.allocatedMinor, allocatedTxnMinor: alloc.allocatedMinor,
        cashAmountMinor: unitCash,
        cashAccountId: effectiveCashAccountId,
      });

      if (!useDirectCashbox && unitCash > 0n) {
        await tx.insert(interUnitClearingEntries).values({
          organizationId: params.organizationId,
          entryDate: params.paymentDate,
          reason: 'shared_till_collection',
          fromUnitId: null,
          toUnitId: alloc.businessUnitId,
          amountMinor: unitCash,
          sourceEntityType: 'sales_receipt',
          sourceEntityId: params.receiptId,
          journalEntryId: params.journalId,
          notes: `${params.voucherNo} (${plan.invoice.invoiceNumber})`,
        });
      }
    }
  }

  await assertSettlementAvailableTx(tx, 'SI', params.plans.map(plan => plan.invoice.id), params.paymentDate);
}
