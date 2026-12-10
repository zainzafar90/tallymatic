import type { MinorUnits } from '@tallymatic/shared';
import { AccountingValidationError } from './errors.js';

export type DepreciationMethod = 'slm' | 'wdv';

export interface FixedAssetDepreciationInput {
  costMinor: MinorUnits;
  salvageMinor: MinorUnits;
  usefulLifeMonths: number;
  method: DepreciationMethod;
  wdvRateBps?: number;
  accumulatedDepMinor: MinorUnits;
  proRataDays?: { activeDays: number; daysInMonth: number };
}

export interface PeriodDepreciationResult {
  depreciationMinor: MinorUnits;
  accumulatedAfterMinor: MinorUnits;
  nbvAfterMinor: MinorUnits;
  becomesFullyDepreciated: boolean;
}

export function computeMonthlyDepreciation(input: FixedAssetDepreciationInput): PeriodDepreciationResult {
  if (input.costMinor <= 0n || input.salvageMinor < 0n || input.salvageMinor > input.costMinor) {
    throw new AccountingValidationError('Invalid asset cost or salvage value', 'INVALID_ASSET_COST');
  }

  if (input.usefulLifeMonths <= 0) {
    throw new AccountingValidationError('Useful life months must be positive', 'INVALID_USEFUL_LIFE');
  }

  const depreciableBase = input.costMinor - input.salvageMinor;
  const remaining = depreciableBase - input.accumulatedDepMinor;

  if (remaining <= 0n) {
    return {
      depreciationMinor: 0n,
      accumulatedAfterMinor: input.accumulatedDepMinor,
      nbvAfterMinor: input.costMinor - input.accumulatedDepMinor,
      becomesFullyDepreciated: true,
    };
  }

  const nbvBefore = input.costMinor - input.accumulatedDepMinor;
  let raw: MinorUnits;

  if (input.method === 'wdv') {
    const rateBps = input.wdvRateBps ?? 0;

    if (rateBps <= 0 || rateBps > 10_000) {
      throw new AccountingValidationError('WDV annual rate (bps) must be between 1 and 10000', 'INVALID_WDV_RATE');
    }

    /* Monthly WDV = NBV * (rateBps / 10000) / 12 */
    raw = (nbvBefore * BigInt(rateBps) + 60_000n) / 120_000n;
  } else {
    const life = BigInt(input.usefulLifeMonths);

    raw = (depreciableBase + life / 2n) / life;
  }

  if (input.proRataDays && input.proRataDays.daysInMonth > 0 && input.proRataDays.activeDays < input.proRataDays.daysInMonth) {
    const active = BigInt(Math.max(1, input.proRataDays.activeDays));
    const totalDays = BigInt(input.proRataDays.daysInMonth);

    raw = (raw * active + totalDays / 2n) / totalDays;
  }

  const bounded = raw < 1n ? 1n : raw;
  const depreciationMinor = bounded > remaining ? remaining : bounded;
  const accumulatedAfterMinor = input.accumulatedDepMinor + depreciationMinor;
  const nbvAfterMinor = input.costMinor - accumulatedAfterMinor;

  return {
    depreciationMinor,
    accumulatedAfterMinor,
    nbvAfterMinor,
    becomesFullyDepreciated: accumulatedAfterMinor >= depreciableBase,
  };
}

export interface AssetDisposalResult {
  netBookValueMinor: MinorUnits;
  gainMinor: MinorUnits;
  lossMinor: MinorUnits;
  signedGainLossMinor: MinorUnits;
}

export function computeAssetDisposal(params: {
  costMinor: MinorUnits;
  accumulatedDepMinor: MinorUnits;
  proceedsMinor: MinorUnits;
}): AssetDisposalResult {
  if (params.proceedsMinor < 0n || params.accumulatedDepMinor < 0n || params.accumulatedDepMinor > params.costMinor) {
    throw new AccountingValidationError('Invalid asset disposal inputs', 'INVALID_DISPOSAL');
  }

  const netBookValueMinor = params.costMinor - params.accumulatedDepMinor;
  const signedGainLossMinor = params.proceedsMinor - netBookValueMinor;

  return {
    netBookValueMinor,
    gainMinor: signedGainLossMinor > 0n ? signedGainLossMinor : 0n,
    lossMinor: signedGainLossMinor < 0n ? -signedGainLossMinor : 0n,
    signedGainLossMinor,
  };
}
