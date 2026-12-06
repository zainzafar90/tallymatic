import {
  allocateLumpSumAcrossInvoices,
  allocateTranche,
  type DivisionSlice,
} from '@tallymatic/accounting-core';
import type { businessUnits, invoiceUnitSlices, salesInvoices } from '@tallymatic/db';
import { toMinor, type MinorUnits, type TrancheAllocationMode } from '@tallymatic/shared';

type InvoiceRow = typeof salesInvoices.$inferSelect;
type SliceRow = typeof invoiceUnitSlices.$inferSelect;
type UnitRow = typeof businessUnits.$inferSelect;

export interface PlannedInvoiceAllocation {
  invoice: InvoiceRow;
  allocation: ReturnType<typeof allocateTranche>;
}

export interface TranchePlanInput {
  targetInvoices: InvoiceRow[];
  invoiceSlicesMap: Map<string, SliceRow[]>;
  unitById: Map<string, UnitRow>;
  totalSettledMinor: MinorUnits;
  allocationMode: TrancheAllocationMode;
  explicitInvoiceId?: string;
  manualSplits?: Array<{ businessUnitId: string; amountMajor: number }>;
}

function toDomainSlices(rows: SliceRow[], unitById: Map<string, UnitRow>): DivisionSlice[] {
  return rows.map((slice) => ({
    businessUnitId: slice.businessUnitId,
    priorityRank: unitById.get(slice.businessUnitId)?.priorityRank ?? 100,
    originalAmountMinor: slice.originalAmountMinor,
    creditedAmountMinor: slice.creditedAmountMinor,
    paidAmountMinor: slice.paidAmountMinor,
    remainingAmountMinor: slice.remainingAmountMinor,
  }));
}

export function buildTranchePlan(input: TranchePlanInput): {
  plans: PlannedInvoiceAllocation[];
  unallocatedMinor: MinorUnits;
} {
  if (input.explicitInvoiceId) {
    const invoice = input.targetInvoices[0]!;
    const domainSlices = toDomainSlices(input.invoiceSlicesMap.get(invoice.id) ?? [], input.unitById);
    const allocation = allocateTranche(
      domainSlices,
      input.totalSettledMinor,
      input.allocationMode,
      input.manualSplits?.map((split) => ({
        businessUnitId: split.businessUnitId,
        amountMinor: toMinor(split.amountMajor),
      }))
    );
    return {
      plans: [{ invoice, allocation }],
      unallocatedMinor: allocation.unallocatedSurplusMinor,
    };
  }

  const fifoMode = input.allocationMode === 'manual' ? 'pro_rata' : input.allocationMode;
  const multi = allocateLumpSumAcrossInvoices(
    input.targetInvoices.map((invoice) => ({
      invoiceId: invoice.id,
      invoiceDate: invoice.invoiceDate,
      slices: toDomainSlices(input.invoiceSlicesMap.get(invoice.id) ?? [], input.unitById),
    })),
    input.totalSettledMinor,
    fifoMode
  );

  const invById = new Map(input.targetInvoices.map((inv) => [inv.id, inv]));
  return {
    plans: multi.perInvoice.map((item) => ({
      invoice: invById.get(item.invoiceId)!,
      allocation: item.allocation,
    })),
    unallocatedMinor: multi.unallocatedCustomerAdvanceMinor,
  };
}
