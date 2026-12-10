import type { ExchangeRateInput, MinorUnits } from '@tallymatic/shared';
import { AccountingValidationError } from './errors.js';
import { convertTxnToBaseMinor } from './fx.js';

export interface LcSettlementInput {
  foreignAmountMinor: MinorUnits;
  bookedBaseMinor: MinorUnits;
  marginDepositMinor: MinorUnits;
  settlementRate: ExchangeRateInput;
  bankChargesMinor?: MinorUnits;
  foreignMinorDigits?: number;
  baseMinorDigits?: number;
}

export interface LcSettlementResult {
  settlementBaseMinor: MinorUnits;
  fxGainMinor: MinorUnits;
  fxLossMinor: MinorUnits;
  bankChargesMinor: MinorUnits;
  netBankOutflowMinor: MinorUnits;
  excessMarginRefundMinor: MinorUnits;
}

export function computeLcSettlement(input: LcSettlementInput): LcSettlementResult {
  if (input.foreignAmountMinor <= 0n || input.bookedBaseMinor <= 0n) {
    throw new AccountingValidationError('LC amount and booked base must be positive', 'INVALID_LC_AMOUNT');
  }

  const bankChargesMinor = input.bankChargesMinor ?? 0n;

  if (input.marginDepositMinor < 0n || bankChargesMinor < 0n) {
    throw new AccountingValidationError('Margin deposit and bank charges cannot be negative', 'INVALID_LC_CHARGES');
  }

  const settlementBaseMinor = convertTxnToBaseMinor(
    input.foreignAmountMinor,
    input.settlementRate,
    input.foreignMinorDigits ?? 2,
    input.baseMinorDigits ?? 2
  );
  const fxDiff = settlementBaseMinor - input.bookedBaseMinor;
  const fxLossMinor = fxDiff > 0n ? fxDiff : 0n;
  const fxGainMinor = fxDiff < 0n ? -fxDiff : 0n;
  const totalCashDue = settlementBaseMinor + bankChargesMinor;
  const netBankOutflowMinor = totalCashDue > input.marginDepositMinor ? totalCashDue - input.marginDepositMinor : 0n;
  const excessMarginRefundMinor =
    input.marginDepositMinor > totalCashDue ? input.marginDepositMinor - totalCashDue : 0n;

  return {
    settlementBaseMinor,
    fxGainMinor,
    fxLossMinor,
    bankChargesMinor,
    netBankOutflowMinor,
    excessMarginRefundMinor,
  };
}
