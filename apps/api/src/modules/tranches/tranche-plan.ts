import {
  allocateTranche,
  type DivisionSlice,
} from '@tezaccount/accounting-core';
import type { accounts, businessUnits, invoiceUnitSlices, salesInvoices, TezAccountTx } from '@tezaccount/db';
import {
  minorStringToBigInt,
  toMinor,
  type MinorUnits,
  type TrancheAllocationMode,
} from '@tezaccount/shared';
import { DomainError } from '../../infra/errors.js';
import { allocateAvailableTx } from '../ledger/settlement-availability.js';

export function assertActiveUnitCashboxes(
  unitRows: Array<typeof businessUnits.$inferSelect>,
  acctRows: Array<typeof accounts.$inferSelect>,
  targetUnitIds?: Set<string>
): void {
  const accountById = new Map(acctRows.map((row) => [row.id, row]));

  for (const unit of unitRows) {
    if (targetUnitIds && !targetUnitIds.has(unit.id)) {
      continue;
    }

    if (!unit.defaultCashAccountId) {
      continue;
    }

    const acct = accountById.get(unit.defaultCashAccountId);

    if (!acct || !acct.isBankOrCash || acct.status !== 'active' || !acct.allowPaymentReceipt) {
      throw new DomainError(
        `Business unit ${unit.code} default cashbox is inactive or not payment-enabled`,
        400,
        'INVALID_UNIT_CASHBOX'
      );
    }
  }
}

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
  holdAsAdvance?: boolean;
  invoiceAllocations?: Array<{ invoiceId: string; amountMajor: string | number }>;
  manualSplits?: Array<{
    businessUnitId: string;
    amountMajor?: string | number;
    amountMinor?: string;
  }>;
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

export function resolveMoneyMinor(
  minorStr: string | undefined,
  majorVal: string | number | undefined,
  field: string,
  scale = 2
): MinorUnits {
  if (minorStr !== undefined) {
    return minorStringToBigInt(minorStr);
  }

  if (majorVal !== undefined) {
    return toMinor(majorVal, scale);
  }

  throw new DomainError(`Missing ${field} amount`, 400, 'MISSING_AMOUNT');
}

function resolveSplitMinor(split: { amountMajor?: string | number; amountMinor?: string }): MinorUnits {
  if (split.amountMinor !== undefined) {
    return minorStringToBigInt(split.amountMinor);
  }

  if (split.amountMajor !== undefined) {
    return toMinor(split.amountMajor);
  }

  throw new DomainError('Manual split requires amountMinor or amountMajor', 400, 'INVALID_MANUAL_SPLIT');
}

export async function buildTranchePlan(tx: TezAccountTx, date: string, input: TranchePlanInput): Promise<{
  plans: PlannedInvoiceAllocation[];
  unallocatedMinor: MinorUnits;
}> {
  if (input.invoiceAllocations && input.invoiceAllocations.length > 0) {
    if (input.allocationMode === 'manual') {
      throw new DomainError('Manual division splits cannot be combined with multi-invoice allocations', 400, 'INVALID_ALLOCATION_MODE');
    }

    const invById = new Map(input.targetInvoices.map((inv) => [inv.id, inv]));
    const seen = new Set<string>();
    let requestedTotal = 0n;
    const plans: PlannedInvoiceAllocation[] = [];

    for (const req of input.invoiceAllocations) {
      if (seen.has(req.invoiceId)) {
        throw new DomainError('Duplicate invoice in allocation list', 400, 'DUPLICATE_INVOICE_ALLOCATION');
      }

      seen.add(req.invoiceId);
      const invoice = invById.get(req.invoiceId);

      if (!invoice) {
        throw new DomainError(`Open invoice not found: ${req.invoiceId}`, 404, 'INVOICE_NOT_FOUND');
      }

      const amtMinor = toMinor(req.amountMajor);

      if (amtMinor > invoice.balanceDueMinor) {
        throw new DomainError(`Allocation exceeds open balance on ${invoice.invoiceNumber}`, 400, 'ALLOCATION_EXCEEDS_BALANCE');
      }

      requestedTotal += amtMinor;

      if (requestedTotal > input.totalSettledMinor) {
        throw new DomainError('Total invoice allocations exceed receipt amount', 400, 'ALLOCATION_EXCEEDS_RECEIPT');
      }

      const domainSlices = toDomainSlices(input.invoiceSlicesMap.get(invoice.id) ?? [], input.unitById);
      const allocation = allocateTranche(domainSlices, amtMinor, input.allocationMode);

      plans.push({ invoice, allocation });
    }

    const totalApplied = plans.reduce((sum, p) => sum + p.allocation.appliedMinor, 0n);

    return { plans, unallocatedMinor: input.totalSettledMinor - totalApplied };
  }

  if (input.holdAsAdvance && !input.explicitInvoiceId) {
    return { plans: [], unallocatedMinor: input.totalSettledMinor };
  }

  if (input.explicitInvoiceId) {
    const invoice = input.targetInvoices[0];

    if (!invoice) {
      throw new DomainError(`Target invoice not found: ${input.explicitInvoiceId}`, 404, 'INVOICE_NOT_FOUND');
    }

    const domainSlices = toDomainSlices(input.invoiceSlicesMap.get(invoice.id) ?? [], input.unitById);
    const allocation = allocateTranche(
      domainSlices,
      input.totalSettledMinor,
      input.allocationMode,
      input.manualSplits?.map((split) => ({
        businessUnitId: split.businessUnitId,
        amountMinor: resolveSplitMinor(split),
      }))
    );

    return {
      plans: [{ invoice, allocation }],
      unallocatedMinor: allocation.unallocatedSurplusMinor,
    };
  }

  if (input.allocationMode === 'manual') {
    throw new DomainError(
      'Manual allocation requires selecting a specific invoice',
      400,
      'MANUAL_REQUIRES_INVOICE'
    );
  }

  const multi = await allocateAvailableTx(tx, 'SI', date,
    input.targetInvoices.map((invoice) => ({
      invoiceId: invoice.id,
      invoiceDate: invoice.invoiceDate,
      slices: toDomainSlices(input.invoiceSlicesMap.get(invoice.id) ?? [], input.unitById),
    })),
    input.totalSettledMinor,
    input.allocationMode
  );

  const invById = new Map(input.targetInvoices.map((inv) => [inv.id, inv]));
  const plans: PlannedInvoiceAllocation[] = [];

  for (const item of multi.perInvoice) {
    const invoice = invById.get(item.invoiceId);

    if (invoice) {
      plans.push({ invoice, allocation: item.allocation });
    }
  }

  return { plans, unallocatedMinor: multi.unallocatedCustomerAdvanceMinor };
}
