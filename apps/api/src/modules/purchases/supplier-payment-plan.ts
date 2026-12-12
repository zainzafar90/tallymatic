import { and, eq } from 'drizzle-orm';
import {
  allocateTranche,
  transitionInvoiceSettlement,
  type DivisionSlice,
} from '@tezaccount/accounting-core';
import {
  interUnitClearingEntries,
  invoiceUnitSlices,
  receiptUnitAllocations,
  supplierBills,
  type businessUnits,
  type TezAccountTx,
} from '@tezaccount/db';
import type { RecordSupplierPaymentInput } from '@tezaccount/shared';
import { DomainError, StateConflictError } from '../../infra/errors.js';
import { allocateAvailableTx, assertSettlementAvailableTx } from '../ledger/settlement-availability.js';
import { allocateSettlementWht } from '../tranches/tranche-journal.js';
import { resolveMoneyMinor } from '../tranches/tranche-plan.js';

export { buildSupplierPaymentJournalLines } from './supplier-payment-journal.js';

export interface PlannedBillAllocation {
  bill: typeof supplierBills.$inferSelect;
  allocation: ReturnType<typeof allocateTranche>;
}

export async function buildSupplierPaymentPlan(tx: TezAccountTx, date: string, params: {
  targetBills: Array<typeof supplierBills.$inferSelect>;
  slicesByBill: Map<string, Array<typeof invoiceUnitSlices.$inferSelect>>;
  unitById: Map<string, typeof businessUnits.$inferSelect>;
  totalSettledMinor: bigint;
  allocationMode: RecordSupplierPaymentInput['allocationMode'];
  explicitBillId?: string;
  manualSplits?: RecordSupplierPaymentInput['manualSplits'];
}): Promise<{ planned: PlannedBillAllocation[]; unallocatedMinor: bigint }> {
  const openDocs: Array<{ invoiceId: string; invoiceDate: string; slices: DivisionSlice[] }> =
    params.targetBills.map((bill) => ({
      invoiceId: bill.id,
      invoiceDate: bill.billDate,
      slices: (params.slicesByBill.get(bill.id) ?? []).map((sl) => ({
        businessUnitId: sl.businessUnitId,
        priorityRank: params.unitById.get(sl.businessUnitId)?.priorityRank ?? 100,
        originalAmountMinor: sl.originalAmountMinor,
        creditedAmountMinor: sl.creditedAmountMinor,
        paidAmountMinor: sl.paidAmountMinor,
        remainingAmountMinor: sl.remainingAmountMinor,
      })),
    }));

  const manualAllocations = params.manualSplits?.map((m) => ({
    businessUnitId: m.businessUnitId,
    amountMinor: resolveMoneyMinor(m.amountMinor, m.amountMajor, 'manual split'),
  }));

  if (params.explicitBillId && openDocs[0] && params.targetBills[0]) {
    const allocation = allocateTranche(
      openDocs[0].slices,
      params.totalSettledMinor,
      params.allocationMode,
      manualAllocations
    );

    return {
      planned: [{ bill: params.targetBills[0], allocation }],
      unallocatedMinor: allocation.unallocatedSurplusMinor,
    };
  }

  if (params.allocationMode === 'manual') {
    throw new DomainError('Manual splits require an explicit billId', 400, 'MANUAL_REQUIRES_BILL');
  }

  const lump = await allocateAvailableTx(tx, 'VI', date, openDocs, params.totalSettledMinor, params.allocationMode);
  const planned: PlannedBillAllocation[] = [];

  for (const item of lump.perInvoice) {
    const bill = params.targetBills.find((b) => b.id === item.invoiceId);

    if (bill) {
      planned.push({ bill, allocation: item.allocation });
    }
  }

  return { planned, unallocatedMinor: lump.unallocatedCustomerAdvanceMinor };
}

export async function applySupplierPaymentPlansTx(
  tx: TezAccountTx,
  params: {
    organizationId: string;
    paymentDate: string;
    voucherNo: string;
    journalId: string;
    paymentId: string;
    bankAccountId: string;
    whtMinor: bigint;
    unallocatedMinor: bigint;
    allocationMode: string;
    planned: PlannedBillAllocation[];
    slicesByBill: Map<string, Array<typeof invoiceUnitSlices.$inferSelect>>;
  }
): Promise<void> {
  const flatAllocs = params.planned.flatMap((plan) =>
    plan.allocation.allocations
      .filter((alloc) => alloc.allocatedMinor > 0n)
      .map((alloc) => ({ billNumber: plan.bill.billNumber, alloc }))
  );
  const whtShares = allocateSettlementWht(
    flatAllocs.map((item) => item.alloc.allocatedMinor),
    params.whtMinor,
    params.unallocatedMinor
  );
  let cursor = 0;

  for (const plan of params.planned) {
    const rawSlices = params.slicesByBill.get(plan.bill.id) ?? [];

    for (const updated of plan.allocation.updatedSlices) {
      const dbSlice = rawSlices.find((row) => row.businessUnitId === updated.businessUnitId);

      if (dbSlice) {
        await tx
          .update(invoiceUnitSlices)
          .set({
            paidTxnMinor: updated.paidAmountMinor,
            remainingTxnMinor: updated.remainingAmountMinor,
            paidAmountMinor: updated.paidAmountMinor,
            remainingAmountMinor: updated.remainingAmountMinor,
            updatedAt: new Date(),
          })
          .where(eq(invoiceUnitSlices.id, dbSlice.id));
      }
    }

    const nextPaid = plan.bill.paidMinor + plan.allocation.appliedMinor;
    const nextBal = plan.bill.balanceDueMinor - plan.allocation.appliedMinor;
    const nextStatus = transitionInvoiceSettlement(plan.bill.status, {
      balanceDueMinor: nextBal,
      paidMinor: nextPaid,
      creditedMinor: 0n,
    });
    const updatedBill = await tx
      .update(supplierBills)
      .set({ paidTxnMinor: nextPaid, balanceDueTxnMinor: nextBal, paidMinor: nextPaid, balanceDueMinor: nextBal, status: nextStatus })
      .where(and(eq(supplierBills.id, plan.bill.id), eq(supplierBills.status, plan.bill.status)))
      .returning({ id: supplierBills.id });

    if (updatedBill.length === 0) {
      throw new StateConflictError(`Concurrent update on supplier bill ${plan.bill.billNumber}`);
    }

    for (const alloc of plan.allocation.allocations) {
      if (alloc.allocatedMinor <= 0n) {
        continue;
      }

      const unitWht = whtShares[cursor] ?? 0n;
      const unitNetCash = alloc.allocatedMinor - unitWht;

      cursor += 1;

      await tx.insert(receiptUnitAllocations).values({
        organizationId: params.organizationId,
        settlementType: 'VP',
        settlementId: params.paymentId,
        documentId: plan.bill.id,
        businessUnitId: alloc.businessUnitId,
        allocationMode: params.allocationMode,
        allocatedTxnMinor: alloc.allocatedMinor,
        allocatedAmountMinor: alloc.allocatedMinor,
        cashAmountMinor: unitNetCash,
        cashAccountId: params.bankAccountId,
      });

      if (unitNetCash > 0n) {
        await tx.insert(interUnitClearingEntries).values({
          organizationId: params.organizationId,
          entryDate: params.paymentDate,
          reason: 'shared_till_supplier_payout',
          fromUnitId: alloc.businessUnitId,
          toUnitId: null,
          amountMinor: unitNetCash,
          sourceEntityType: 'supplier_payment',
          sourceEntityId: params.paymentId,
          journalEntryId: params.journalId,
          notes: `${params.voucherNo} (${plan.bill.billNumber})`,
        });
      }
    }
  }

  await assertSettlementAvailableTx(tx, 'VI', params.planned.map(plan => plan.bill.id), params.paymentDate);
}
