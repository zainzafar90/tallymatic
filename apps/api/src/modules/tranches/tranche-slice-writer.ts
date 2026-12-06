import { and, eq } from 'drizzle-orm';
import { transitionInvoiceSettlement } from '@tallymatic/accounting-core';
import {
  interUnitClearingEntries,
  invoiceUnitSlices,
  receiptUnitAllocations,
  salesInvoices,
  type businessUnits,
  type TallymaticTx,
} from '@tallymatic/db';
import { StateConflictError } from '../../infra/errors.js';
import type { PlannedInvoiceAllocation } from './tranche-plan.js';

export interface ApplyTrancheSlicesParams {
  organizationId: string;
  paymentDate: string;
  allocationMode: string;
  bankAccountId: string;
  receiptId: string;
  voucherNo: string;
  journalId: string;
  plans: PlannedInvoiceAllocation[];
  invoiceSlicesMap: Map<string, Array<typeof invoiceUnitSlices.$inferSelect>>;
  unitById: Map<string, typeof businessUnits.$inferSelect>;
}

export async function applyPlannedSlicesTx(
  tx: TallymaticTx,
  params: ApplyTrancheSlicesParams
): Promise<void> {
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

      await tx.insert(receiptUnitAllocations).values({
        organizationId: params.organizationId,
        settlementType: 'SR',
        settlementId: params.receiptId,
        documentId: plan.invoice.id,
        businessUnitId: alloc.businessUnitId,
        allocationMode: params.allocationMode,
        allocatedAmountMinor: alloc.allocatedMinor,
        cashAccountId: params.bankAccountId,
      });

      const unit = params.unitById.get(alloc.businessUnitId);

      if (!unit?.defaultCashAccountId) {
        await tx.insert(interUnitClearingEntries).values({
          organizationId: params.organizationId,
          entryDate: params.paymentDate,
          reason: 'shared_till_collection',
          fromUnitId: null,
          toUnitId: alloc.businessUnitId,
          amountMinor: alloc.allocatedMinor,
          sourceEntityType: 'sales_receipt',
          sourceEntityId: params.receiptId,
          journalEntryId: params.journalId,
          notes: `${params.voucherNo} (${plan.invoice.invoiceNumber})`,
        });
      }
    }
  }
}
