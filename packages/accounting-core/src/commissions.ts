import { mulBps, type CommissionTaxBasis, type MinorUnits } from '@tezaccount/shared';
import { AccountingValidationError } from './errors.js';

export interface CommissionCalcInput {
  subtotalMinor: MinorUnits;
  discountMinor: MinorUnits;
  taxMinor: MinorUnits;
  taxBasis: CommissionTaxBasis;
  commissionRateBps: number;
}

export interface CommissionCalcResult {
  basisMinor: MinorUnits;
  commissionMinor: MinorUnits;
}

export function computeSalesCommission(input: CommissionCalcInput): CommissionCalcResult {
  if (input.commissionRateBps < 0 || input.commissionRateBps > 10_000) {
    throw new AccountingValidationError('Commission rate (bps) must be between 0 and 10000', 'INVALID_COMMISSION_RATE');
  }

  const netExTax = input.subtotalMinor - input.discountMinor;
  const basisMinor = input.taxBasis === 'inc_tax' ? netExTax + input.taxMinor : netExTax;

  if (basisMinor <= 0n || input.commissionRateBps === 0) {
    return { basisMinor: basisMinor > 0n ? basisMinor : 0n, commissionMinor: 0n };
  }

  return {
    basisMinor,
    commissionMinor: mulBps(basisMinor, input.commissionRateBps),
  };
}

export function computeTargetAttainmentPct(actualMinor: MinorUnits, targetMinor: MinorUnits): number {
  if (targetMinor <= 0n) {
    return 0;
  }

  return Number(((Number(actualMinor) / Number(targetMinor)) * 100).toFixed(2));
}
