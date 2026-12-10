import type { LateClaimSurplusMode, MinorUnits } from '@tezaccount/shared';
import { AccountingValidationError } from './errors.js';
import { allocateTranche, type DivisionSlice } from './tranche-allocator.js';

export interface InterUnitClearingObligation {
  fromBusinessUnitId: string;
  toBusinessUnitId: string;
  amountMinor: MinorUnits;
  reason: 'late_claim_cross_offset';
}

export interface ClaimSliceAdjustmentResult {
  claimedUnitId: string;
  directUnitCreditMinor: MinorUnits;
  surplusMinor: MinorUnits;
  surplusMode: LateClaimSurplusMode;
  crossOffsets: InterUnitClearingObligation[];
  customerCreditLeftoverMinor: MinorUnits;
  cashRefundMinor: MinorUnits;
  updatedSlices: DivisionSlice[];
}

export function applyClaimCreditToSlices(
  slices: DivisionSlice[],
  claimedBusinessUnitId: string,
  claimAmountMinor: MinorUnits,
  surplusMode: LateClaimSurplusMode = 'cross_offset_with_clearing'
): ClaimSliceAdjustmentResult {
  if (claimAmountMinor <= 0n) {
    throw new AccountingValidationError('Claim credit amount must be positive', 'INVALID_CLAIM_AMOUNT');
  }

  const target = slices.find((slice) => slice.businessUnitId === claimedBusinessUnitId);

  if (!target) {
    throw new AccountingValidationError(
      `Business unit ${claimedBusinessUnitId} not found on invoice slices`,
      'CLAIM_UNIT_NOT_FOUND'
    );
  }

  const directUnitCreditMinor =
    claimAmountMinor <= target.remainingAmountMinor ? claimAmountMinor : target.remainingAmountMinor;
  const surplusMinor = claimAmountMinor - directUnitCreditMinor;

  const workingSlices: DivisionSlice[] = slices.map((slice) =>
    slice.businessUnitId === claimedBusinessUnitId
      ? {
          ...slice,
          creditedAmountMinor: slice.creditedAmountMinor + directUnitCreditMinor,
          remainingAmountMinor: slice.remainingAmountMinor - directUnitCreditMinor,
        }
      : { ...slice }
  );

  const crossOffsets: InterUnitClearingObligation[] = [];
  let customerCreditLeftoverMinor = 0n;
  let cashRefundMinor = 0n;

  if (surplusMinor > 0n) {
    if (surplusMode === 'cross_offset_with_clearing') {
      const otherOpen = workingSlices.filter(
        (slice) => slice.businessUnitId !== claimedBusinessUnitId && slice.remainingAmountMinor > 0n
      );
      const otherTotal = otherOpen.reduce((sum, slice) => sum + slice.remainingAmountMinor, 0n);

      if (otherTotal > 0n) {
        const offsetAmount = surplusMinor <= otherTotal ? surplusMinor : otherTotal;
        const offsetAlloc = allocateTranche(otherOpen, offsetAmount, 'pro_rata');

        for (const alloc of offsetAlloc.allocations) {
          if (alloc.allocatedMinor > 0n) {
            crossOffsets.push({
              fromBusinessUnitId: claimedBusinessUnitId,
              toBusinessUnitId: alloc.businessUnitId,
              amountMinor: alloc.allocatedMinor,
              reason: 'late_claim_cross_offset',
            });
            const otherSlice = workingSlices.find((item) => item.businessUnitId === alloc.businessUnitId);

            if (otherSlice) {
              otherSlice.paidAmountMinor += alloc.allocatedMinor;
              otherSlice.remainingAmountMinor -= alloc.allocatedMinor;
            }
          }
        }

        customerCreditLeftoverMinor = surplusMinor - offsetAmount;
      } else {
        customerCreditLeftoverMinor = surplusMinor;
      }
    } else if (surplusMode === 'unit_customer_credit') {
      customerCreditLeftoverMinor = surplusMinor;
    } else if (surplusMode === 'cash_refund') {
      cashRefundMinor = surplusMinor;
    }
  }

  return {
    claimedUnitId: claimedBusinessUnitId,
    directUnitCreditMinor,
    surplusMinor,
    surplusMode,
    crossOffsets,
    customerCreditLeftoverMinor,
    cashRefundMinor,
    updatedSlices: workingSlices,
  };
}
