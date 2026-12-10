import {
  FX_RATE_SCALE,
  parseExchangeRateScaled,
  type ExchangeRateInput,
  type MinorUnits,
} from '@tezaccount/shared';
import { AccountingValidationError } from './errors.js';

export function convertTxnToBaseMinor(
  txnMinor: MinorUnits,
  rateToBase: ExchangeRateInput,
  foreignMinorDigits = 2,
  baseMinorDigits = 2
): MinorUnits {
  let rateScaled: bigint;

  try {
    rateScaled = parseExchangeRateScaled(rateToBase);
  } catch {
    throw new AccountingValidationError('FX exchange rate must be strictly positive', 'INVALID_FX_RATE');
  }

  const sign = txnMinor < 0n ? -1n : 1n;
  const abs = txnMinor < 0n ? -txnMinor : txnMinor;
  const digitDiff = baseMinorDigits - foreignMinorDigits;
  let num = abs * rateScaled;
  let den = FX_RATE_SCALE;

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
  closingRate: ExchangeRateInput;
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

export interface SettlementFxPlugInput {
  settledTxnMinor: MinorUnits;
  remainingTxnMinor: MinorUnits;
  remainingBaseMinor: MinorUnits;
  settlementBaseMinor: MinorUnits;
}

export interface SettlementFxPlugResult {
  carryingRelievedBaseMinor: MinorUnits;
  remainingAfterTxnMinor: MinorUnits;
  remainingAfterBaseMinor: MinorUnits;
  signedFxGainLossMinor: MinorUnits;
  fxGainMinor: MinorUnits;
  fxLossMinor: MinorUnits;
}

/* Plug realized FX so zero txn guarantees zero base */
export function computeSettlementFxPlug(input: SettlementFxPlugInput): SettlementFxPlugResult {
  const { settledTxnMinor, remainingTxnMinor, remainingBaseMinor, settlementBaseMinor } = input;

  if (settledTxnMinor <= 0n || remainingTxnMinor <= 0n || settledTxnMinor > remainingTxnMinor) {
    throw new AccountingValidationError('Invalid FX settlement transaction amount', 'INVALID_FX_SETTLEMENT');
  }

  if (remainingBaseMinor <= 0n || settlementBaseMinor <= 0n) {
    throw new AccountingValidationError('FX carrying and settlement base amounts must be positive', 'INVALID_FX_SETTLEMENT');
  }

  const carryingRelievedBaseMinor =
    settledTxnMinor === remainingTxnMinor
      ? remainingBaseMinor
      : (remainingBaseMinor * settledTxnMinor + remainingTxnMinor / 2n) / remainingTxnMinor;
  const remainingAfterTxnMinor = remainingTxnMinor - settledTxnMinor;
  const remainingAfterBaseMinor = remainingBaseMinor - carryingRelievedBaseMinor;
  const signedFxGainLossMinor = carryingRelievedBaseMinor - settlementBaseMinor;
  const fxGainMinor = signedFxGainLossMinor > 0n ? signedFxGainLossMinor : 0n;
  const fxLossMinor = signedFxGainLossMinor < 0n ? -signedFxGainLossMinor : 0n;

  return {
    carryingRelievedBaseMinor,
    remainingAfterTxnMinor,
    remainingAfterBaseMinor,
    signedFxGainLossMinor,
    fxGainMinor,
    fxLossMinor,
  };
}

export interface ForeignBankReliefInput {
  paidTxnMinor: MinorUnits;
  bankBalanceTxnMinor: MinorUnits;
  bankBalanceBaseMinor: MinorUnits;
}

export interface ForeignBankReliefResult {
  relievedBaseMinor: MinorUnits;
  remainingBankTxnMinor: MinorUnits;
  remainingBankBaseMinor: MinorUnits;
}

/* Relieve foreign bank at moving-average carrying rate */
export function computeForeignBankRelief(input: ForeignBankReliefInput): ForeignBankReliefResult {
  const { paidTxnMinor, bankBalanceTxnMinor, bankBalanceBaseMinor } = input;

  if (paidTxnMinor <= 0n || bankBalanceTxnMinor <= 0n || paidTxnMinor > bankBalanceTxnMinor) {
    throw new AccountingValidationError('Invalid foreign bank outflow amount', 'INVALID_FX_BANK_RELIEF');
  }

  if (bankBalanceBaseMinor < 0n) {
    throw new AccountingValidationError('Foreign bank carrying base balance cannot be negative', 'INVALID_FX_BANK_RELIEF');
  }

  const relievedBaseMinor =
    paidTxnMinor === bankBalanceTxnMinor
      ? bankBalanceBaseMinor
      : (bankBalanceBaseMinor * paidTxnMinor + bankBalanceTxnMinor / 2n) / bankBalanceTxnMinor;

  return {
    relievedBaseMinor,
    remainingBankTxnMinor: bankBalanceTxnMinor - paidTxnMinor,
    remainingBankBaseMinor: bankBalanceBaseMinor - relievedBaseMinor,
  };
}

export function splitForeignSlicesToBase<T extends { id: string; txnMinor: MinorUnits }>(
  slices: readonly T[],
  totalBaseMinor: MinorUnits
): Array<{ id: string; txnMinor: MinorUnits; baseMinor: MinorUnits }> {
  if (slices.length === 0) {
    return [];
  }

  const totalTxn = slices.reduce((sum, s) => sum + s.txnMinor, 0n);

  if (totalTxn <= 0n || totalBaseMinor < 0n) {
    throw new AccountingValidationError('Foreign slices require positive transaction total', 'INVALID_FX_SLICES');
  }

  const mapped = slices.map((s, idx) => {
    const num = totalBaseMinor * s.txnMinor;
    const floor = num / totalTxn;
    const rem = num % totalTxn;

    return { id: s.id, txnMinor: s.txnMinor, baseMinor: floor, rem, idx };
  });
  let leftover = totalBaseMinor - mapped.reduce((sum, m) => sum + m.baseMinor, 0n);
  const byRemainder = [...mapped].sort((a, b) => {
    if (b.rem !== a.rem) {
      return b.rem > a.rem ? 1 : -1;
    }

    return a.idx - b.idx;
  });

  for (const item of byRemainder) {
    if (leftover <= 0n) {
      break;
    }

    item.baseMinor += 1n;
    leftover -= 1n;
  }

  return mapped.map(({ id, txnMinor, baseMinor }) => ({ id, txnMinor, baseMinor }));
}
