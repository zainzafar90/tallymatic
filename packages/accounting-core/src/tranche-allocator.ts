import type { MinorUnits, TrancheAllocationMode } from '@tallymatic/shared';
import { AccountingValidationError } from './errors.js';

export interface DivisionSlice {
  businessUnitId: string;
  businessUnitName?: string;
  priorityRank: number;
  originalAmountMinor: MinorUnits;
  creditedAmountMinor: MinorUnits;
  paidAmountMinor: MinorUnits;
  remainingAmountMinor: MinorUnits;
}

export interface TrancheUnitAllocation {
  businessUnitId: string;
  allocatedMinor: MinorUnits;
  remainingAfterMinor: MinorUnits;
}

export interface TrancheAllocationResult {
  mode: TrancheAllocationMode;
  appliedMinor: MinorUnits;
  unallocatedSurplusMinor: MinorUnits;
  allocations: TrancheUnitAllocation[];
  updatedSlices: DivisionSlice[];
}

function distributeProRata(
  slices: DivisionSlice[],
  amountToApply: MinorUnits,
  totalRemaining: MinorUnits,
  allocMap: Map<string, MinorUnits>
): void {
  const open = slices.filter((slice) => slice.remainingAmountMinor > 0n);
  const computed = open.map((slice) => {
    const numerator = amountToApply * slice.remainingAmountMinor;

    return { slice, share: numerator / totalRemaining, remainder: numerator % totalRemaining };
  });

  let distributed = computed.reduce((sum, item) => sum + item.share, 0n);
  let penniesLeft = amountToApply - distributed;

  /* Largest remainder, then priorityRank, then unit id */
  computed.sort((a, b) => {
    if (b.remainder !== a.remainder) {
      return b.remainder > a.remainder ? 1 : -1;
    }

    if (a.slice.priorityRank !== b.slice.priorityRank) {
      return a.slice.priorityRank - b.slice.priorityRank;
    }

    return a.slice.businessUnitId.localeCompare(b.slice.businessUnitId);
  });

  for (const item of computed) {
    if (penniesLeft <= 0n) {
      break;
    }

    if (item.share < item.slice.remainingAmountMinor) {
      item.share += 1n;
      penniesLeft -= 1n;
      distributed += 1n;
    }
  }

  if (distributed !== amountToApply) {
    throw new AccountingValidationError(
      `Pro-Rata invariant violated: distributed ${distributed} !== ${amountToApply}`,
      'PRO_RATA_INVARIANT'
    );
  }

  for (const item of computed) {
    allocMap.set(item.slice.businessUnitId, item.share);
  }
}

export function allocateTranche(
  slices: DivisionSlice[],
  trancheAmountMinor: MinorUnits,
  mode: TrancheAllocationMode = 'pro_rata',
  manualSplits?: Array<{ businessUnitId: string; amountMinor: MinorUnits }>
): TrancheAllocationResult {
  if (trancheAmountMinor <= 0n) {
    throw new AccountingValidationError('Tranche payment amount must be positive', 'INVALID_TRANCHE_AMOUNT');
  }

  const totalRemaining = slices.reduce((sum, slice) => sum + slice.remainingAmountMinor, 0n);

  if (totalRemaining <= 0n) {
    return {
      mode,
      appliedMinor: 0n,
      unallocatedSurplusMinor: trancheAmountMinor,
      allocations: slices.map((slice) => ({
        businessUnitId: slice.businessUnitId,
        allocatedMinor: 0n,
        remainingAfterMinor: slice.remainingAmountMinor,
      })),
      updatedSlices: slices.map((slice) => ({ ...slice })),
    };
  }

  const amountToApply = trancheAmountMinor <= totalRemaining ? trancheAmountMinor : totalRemaining;
  const unallocatedSurplusMinor = trancheAmountMinor - amountToApply;
  const allocMap = new Map<string, MinorUnits>(slices.map((slice) => [slice.businessUnitId, 0n]));

  if (mode === 'pro_rata') {
    distributeProRata(slices, amountToApply, totalRemaining, allocMap);
  } else if (mode === 'priority_waterfall') {
    const ordered = [...slices].sort((a, b) => {
      if (a.priorityRank !== b.priorityRank) {
        return a.priorityRank - b.priorityRank;
      }

      return a.businessUnitId.localeCompare(b.businessUnitId);
    });
    let left = amountToApply;

    for (const slice of ordered) {
      if (left <= 0n) {
        break;
      }

      const take = left <= slice.remainingAmountMinor ? left : slice.remainingAmountMinor;

      allocMap.set(slice.businessUnitId, take);
      left -= take;
    }
  } else if (mode === 'manual') {
    if (!manualSplits || manualSplits.length === 0) {
      throw new AccountingValidationError('Manual allocation mode requires explicit manualSplits', 'MISSING_MANUAL_SPLITS');
    }

    let splitSum = 0n;

    for (const split of manualSplits) {
      if (split.amountMinor < 0n) {
        throw new AccountingValidationError('Manual split cannot be negative', 'NEGATIVE_MANUAL_SPLIT');
      }

      const slice = slices.find((item) => item.businessUnitId === split.businessUnitId);

      if (!slice) {
        throw new AccountingValidationError(
          `Unknown businessUnitId in manual split: ${split.businessUnitId}`,
          'UNKNOWN_MANUAL_UNIT'
        );
      }

      const nextForUnit = (allocMap.get(split.businessUnitId) ?? 0n) + split.amountMinor;

      if (nextForUnit > slice.remainingAmountMinor) {
        throw new AccountingValidationError(
          `Manual split (${nextForUnit}) exceeds remaining balance (${slice.remainingAmountMinor}) for unit ${split.businessUnitId}`,
          'MANUAL_SPLIT_OVER_BALANCE'
        );
      }

      allocMap.set(split.businessUnitId, nextForUnit);
      splitSum += split.amountMinor;
    }

    if (splitSum !== amountToApply) {
      throw new AccountingValidationError(
        `Manual splits sum (${splitSum}) must equal amount to apply (${amountToApply})`,
        'MANUAL_SPLIT_SUM_MISMATCH'
      );
    }
  }

  const updatedSlices: DivisionSlice[] = slices.map((slice) => {
    const paidNow = allocMap.get(slice.businessUnitId) ?? 0n;
    const nextRemaining = slice.remainingAmountMinor - paidNow;

    if (nextRemaining < 0n) {
      throw new AccountingValidationError(`Over-allocation detected for unit ${slice.businessUnitId}`, 'OVER_ALLOCATION');
    }

    return {
      ...slice,
      paidAmountMinor: slice.paidAmountMinor + paidNow,
      remainingAmountMinor: nextRemaining,
    };
  });

  return {
    mode,
    appliedMinor: amountToApply,
    unallocatedSurplusMinor,
    allocations: updatedSlices.map((slice) => ({
      businessUnitId: slice.businessUnitId,
      allocatedMinor: allocMap.get(slice.businessUnitId) ?? 0n,
      remainingAfterMinor: slice.remainingAmountMinor,
    })),
    updatedSlices,
  };
}
