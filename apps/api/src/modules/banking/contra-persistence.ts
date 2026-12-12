import { and, eq } from 'drizzle-orm';
import { transitionInvoiceSettlement } from '@tezaccount/accounting-core';
import {
  interUnitClearingEntries,
  invoiceUnitSlices,
  receiptUnitAllocations,
  salesInvoices,
  supplierBills,
  type TezAccountTx,
} from '@tezaccount/db';
import { StateConflictError } from '../../infra/errors.js';
import { assertSettlementAvailableTx } from '../ledger/settlement-availability.js';
import type { PlannedBillAllocation } from '../purchases/supplier-payment-plan.js';
import type { PlannedInvoiceAllocation } from '../tranches/tranche-plan.js';
import type { ContraClearingPair } from './contra-helpers.js';

export async function applyContraDocumentUpdatesTx(
  tx: TezAccountTx,
  params: {
    organizationId: string;
    contraDate: string;
    journalId: string;
    voucherNo: string;
    arPlans: PlannedInvoiceAllocation[];
    apPlans: PlannedBillAllocation[];
    clearingPairs: ContraClearingPair[];
    siSliceMap: Map<string, Array<typeof invoiceUnitSlices.$inferSelect>>;
    viSliceMap: Map<string, Array<typeof invoiceUnitSlices.$inferSelect>>;
  }
): Promise<void> {
  for (const plan of params.arPlans) {
    const nextPaid = plan.invoice.paidMinor + plan.allocation.appliedMinor;
    const nextBal = plan.invoice.balanceDueMinor - plan.allocation.appliedMinor;
    const nextStatus = transitionInvoiceSettlement(plan.invoice.status, {
      balanceDueMinor: nextBal,
      paidMinor: nextPaid,
      creditedMinor: plan.invoice.creditedMinor,
    });
    const res = await tx
      .update(salesInvoices)
      .set({ paidMinor: nextPaid, balanceDueMinor: nextBal, status: nextStatus })
      .where(and(eq(salesInvoices.id, plan.invoice.id), eq(salesInvoices.status, plan.invoice.status)))
      .returning({ id: salesInvoices.id });

    if (res.length === 0) {
      throw new StateConflictError(`Concurrent invoice update during contra ${params.voucherNo}`);
    }

    for (const sl of plan.allocation.updatedSlices) {
      const dbSlice = (params.siSliceMap.get(plan.invoice.id) ?? []).find(
        (r) => r.businessUnitId === sl.businessUnitId
      );

      if (dbSlice) {
        await tx
          .update(invoiceUnitSlices)
          .set({
            paidAmountMinor: sl.paidAmountMinor,
            remainingAmountMinor: sl.remainingAmountMinor,
            paidTxnMinor: sl.paidAmountMinor,
            remainingTxnMinor: sl.remainingAmountMinor,
            updatedAt: new Date(),
          })
          .where(eq(invoiceUnitSlices.id, dbSlice.id));
      }
    }

    for (const alloc of plan.allocation.allocations) {
      if (alloc.allocatedMinor > 0n) {
        await tx.insert(receiptUnitAllocations).values({
          organizationId: params.organizationId,
          settlementType: 'CN_AR',
          settlementId: params.journalId,
          documentId: plan.invoice.id,
          businessUnitId: alloc.businessUnitId,
          allocationMode: 'pro_rata',
          allocatedTxnMinor: alloc.allocatedMinor,
          allocatedAmountMinor: alloc.allocatedMinor,
        });
      }
    }
  }

  for (const plan of params.apPlans) {
    const nextPaid = plan.bill.paidMinor + plan.allocation.appliedMinor;
    const nextBal = plan.bill.balanceDueMinor - plan.allocation.appliedMinor;
    const nextStatus = transitionInvoiceSettlement(plan.bill.status, {
      balanceDueMinor: nextBal,
      paidMinor: nextPaid,
      creditedMinor: 0n,
    });
    const res = await tx
      .update(supplierBills)
      .set({ paidMinor: nextPaid, balanceDueMinor: nextBal, paidTxnMinor: nextPaid, balanceDueTxnMinor: nextBal, status: nextStatus })
      .where(and(eq(supplierBills.id, plan.bill.id), eq(supplierBills.status, plan.bill.status)))
      .returning({ id: supplierBills.id });

    if (res.length === 0) {
      throw new StateConflictError(`Concurrent bill update during contra ${params.voucherNo}`);
    }

    for (const sl of plan.allocation.updatedSlices) {
      const dbSlice = (params.viSliceMap.get(plan.bill.id) ?? []).find(
        (r) => r.businessUnitId === sl.businessUnitId
      );

      if (dbSlice) {
        await tx
          .update(invoiceUnitSlices)
          .set({
            paidAmountMinor: sl.paidAmountMinor,
            remainingAmountMinor: sl.remainingAmountMinor,
            paidTxnMinor: sl.paidAmountMinor,
            remainingTxnMinor: sl.remainingAmountMinor,
            updatedAt: new Date(),
          })
          .where(eq(invoiceUnitSlices.id, dbSlice.id));
      }
    }

    for (const alloc of plan.allocation.allocations) {
      if (alloc.allocatedMinor > 0n) {
        await tx.insert(receiptUnitAllocations).values({
          organizationId: params.organizationId,
          settlementType: 'CN_AP',
          settlementId: params.journalId,
          documentId: plan.bill.id,
          businessUnitId: alloc.businessUnitId,
          allocationMode: 'pro_rata',
          allocatedTxnMinor: alloc.allocatedMinor,
          allocatedAmountMinor: alloc.allocatedMinor,
        });
      }
    }
  }

  await assertSettlementAvailableTx(tx, 'SI', params.arPlans.map(plan => plan.invoice.id), params.contraDate);
  await assertSettlementAvailableTx(tx, 'VI', params.apPlans.map(plan => plan.bill.id), params.contraDate);

  for (const pair of params.clearingPairs) {
    await tx.insert(interUnitClearingEntries).values({
      organizationId: params.organizationId,
      entryDate: params.contraDate,
      reason: 'contra_cross_unit_offset',
      fromUnitId: pair.fromUnitId,
      toUnitId: pair.toUnitId,
      amountMinor: pair.amountMinor,
      sourceEntityType: 'contra_payment',
      sourceEntityId: params.journalId,
      journalEntryId: params.journalId,
      notes: `${params.voucherNo} cross-unit contra clearing`,
    });
  }
}
