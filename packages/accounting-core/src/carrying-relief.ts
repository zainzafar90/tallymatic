import { AccountingValidationError } from './errors.js';

export function computeStrictCarryingRelief(params: {
  settledTxnMinor: bigint;
  remainingTxnMinor: bigint;
  remainingBaseMinor: bigint;
  label: string;
}): bigint {
  const { settledTxnMinor, remainingTxnMinor, remainingBaseMinor, label } = params;

  if (settledTxnMinor <= 0n) {
    return 0n;
  }

  if (settledTxnMinor === remainingTxnMinor) {
    if (remainingBaseMinor <= 0n) {
      throw new AccountingValidationError(`Cannot settle ${label} with zero base carrying amount`, 'FX_CARRYING_BASE_TOO_SMALL');
    }

    return remainingBaseMinor;
  }

  if (remainingBaseMinor <= 1n) {
    throw new AccountingValidationError(
      `Cannot partially settle ${label} carrying only 1 base minor unit; settle in full`,
      'FX_CARRYING_BASE_TOO_SMALL'
    );
  }

  const raw = (remainingBaseMinor * settledTxnMinor + remainingTxnMinor / 2n) / remainingTxnMinor;

  if (raw < 1n) {
    return 1n;
  }

  if (raw >= remainingBaseMinor) {
    return remainingBaseMinor - 1n;
  }

  return raw;
}
