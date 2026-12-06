import type { MinorUnits } from '@tallymatic/shared';
import { AccountingValidationError } from './errors.js';

const RATE_SCALE = 100_000_000n;

export function convertTxnToBaseMinor(
  txnMinor: MinorUnits,
  rateToBase: number,
  foreignMinorDigits = 2,
  baseMinorDigits = 2
): MinorUnits {
  if (!Number.isFinite(rateToBase) || rateToBase <= 0) {
    throw new AccountingValidationError('FX exchange rate must be strictly positive', 'INVALID_FX_RATE');
  }

  const rateScaled = BigInt(Math.round(rateToBase * Number(RATE_SCALE)));
  const sign = txnMinor < 0n ? -1n : 1n;
  const abs = txnMinor < 0n ? -txnMinor : txnMinor;
  const digitDiff = baseMinorDigits - foreignMinorDigits;
  let num = abs * rateScaled;
  let den = RATE_SCALE;

  if (digitDiff > 0) {
    num *= 10n ** BigInt(digitDiff);
  } else if (digitDiff < 0) {
    den *= 10n ** BigInt(-digitDiff);
  }

  const converted = (num + den / 2n) / den;

  return sign * converted;
}

export function computeFxRevaluationDeltaMinor(params: {
  foreignBalanceMinor: MinorUnits;
  historicalBaseMinor: MinorUnits;
  closingRate: number;
  foreignMinorDigits?: number;
  baseMinorDigits?: number;
}): { revaluedBaseMinor: MinorUnits; gainLossMinor: MinorUnits } {
  const revaluedBaseMinor = convertTxnToBaseMinor(
    params.foreignBalanceMinor,
    params.closingRate,
    params.foreignMinorDigits ?? 2,
    params.baseMinorDigits ?? 2
  );
  const gainLossMinor = revaluedBaseMinor - params.historicalBaseMinor;

  return { revaluedBaseMinor, gainLossMinor };
}
