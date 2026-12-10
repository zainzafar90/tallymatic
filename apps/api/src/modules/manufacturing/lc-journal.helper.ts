import { convertTxnToBaseMinor, type JournalLineInput, type LcSettlementResult } from '@tezaccount/accounting-core';
import { CURRENCY_BY_CODE, minorStringToBigInt, toMinor, type ExchangeRateInput } from '@tezaccount/shared';
import { DomainError } from '../../infra/errors.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';

export function resolveLcOpenAmounts(params: {
  baseCurrency: string;
  currencyCode: string;
  amountMajor?: string | number;
  amountMinor?: string;
  exchangeRate: ExchangeRateInput;
  marginDepositMajor?: string | number;
  bankChargesMajor?: string | number;
}) {
  const baseDigits = CURRENCY_BY_CODE.get(params.baseCurrency.toUpperCase())?.minorDigits ?? 2;
  const foreignDigits = CURRENCY_BY_CODE.get(params.currencyCode)?.minorDigits ?? 2;
  let foreignAmountMinor: bigint;

  if (params.amountMinor !== undefined) {
    foreignAmountMinor = minorStringToBigInt(params.amountMinor);
  } else if (params.amountMajor !== undefined) {
    foreignAmountMinor = toMinor(params.amountMajor, foreignDigits);
  } else {
    throw new DomainError('LC requires amountMajor or amountMinor', 400, 'MISSING_LC_AMOUNT');
  }

  const baseAmountMinor = convertTxnToBaseMinor(foreignAmountMinor, params.exchangeRate, foreignDigits, baseDigits);

  if (baseAmountMinor <= 0n) {
    throw new DomainError('LC base-currency amount must be strictly positive', 400, 'ZERO_LC_BASE_AMOUNT');
  }

  const marginMinor = params.marginDepositMajor !== undefined ? toMinor(params.marginDepositMajor, baseDigits) : 0n;
  const feesMinor = params.bankChargesMajor !== undefined ? toMinor(params.bankChargesMajor, baseDigits) : 0n;

  return { baseDigits, foreignAmountMinor, baseAmountMinor, marginMinor, feesMinor };
}

export function buildLcMarginJournalLines(params: {
  lcNumber: string;
  date: string;
  supplierId: string;
  bankCode: string;
  businessUnitId?: string;
  marginMinor: bigint;
  feesMinor: bigint;
}): JournalLineInput[] {
  const lines: JournalLineInput[] = [];

  if (params.marginMinor > 0n) {
    lines.push({
      accountCode: NOMINAL_CODES.LC_MARGIN_DEPOSIT,
      description: `${params.lcNumber} margin deposit`,
      debitBaseMinor: params.marginMinor,
      creditBaseMinor: 0n,
      businessUnitId: params.businessUnitId,
      partyType: 'supplier',
      partyId: params.supplierId,
    });
  }

  if (params.feesMinor > 0n) {
    lines.push({
      accountCode: NOMINAL_CODES.BANK_LC_CHARGES,
      description: `${params.lcNumber} bank charges`,
      debitBaseMinor: params.feesMinor,
      creditBaseMinor: 0n,
      businessUnitId: params.businessUnitId,
    });
  }

  lines.push({
    accountCode: params.bankCode,
    description: `${params.lcNumber} margin and fees`,
    debitBaseMinor: 0n,
    creditBaseMinor: params.marginMinor + params.feesMinor,
    businessUnitId: params.businessUnitId,
    cashSettledAt: `${params.date}T00:00:00.000Z`,
  });

  return lines;
}

export function buildLcSettlementJournalLines(params: {
  lcNumber: string;
  settledDate: string;
  supplierId: string;
  bankCode: string;
  liabilityCode: string;
  currencyCode?: string;
  exchangeRate?: string;
  foreignAmountMinor?: bigint;
  businessUnitId?: string;
  bookedBaseMinor: bigint;
  marginDepositMinor: bigint;
  calc: LcSettlementResult;
}): JournalLineInput[] {
  const settledIso = `${params.settledDate}T00:00:00.000Z`;
  const lines: JournalLineInput[] = [
    {
      accountCode: params.liabilityCode,
      description: `${params.lcNumber} settle import liability`,
      currencyCode: params.currencyCode,
      exchangeRate: params.exchangeRate,
      debitTxnMinor: params.foreignAmountMinor ?? params.bookedBaseMinor,
      creditTxnMinor: 0n,
      debitBaseMinor: params.bookedBaseMinor,
      creditBaseMinor: 0n,
      businessUnitId: params.businessUnitId,
      partyType: 'supplier',
      partyId: params.supplierId,
    },
  ];

  if (params.calc.fxLossMinor > 0n) {
    lines.push({ accountCode: NOMINAL_CODES.FX_REALIZED_LOSS, description: `${params.lcNumber} FX loss`, debitBaseMinor: params.calc.fxLossMinor, creditBaseMinor: 0n, businessUnitId: params.businessUnitId });
  }

  if (params.calc.bankChargesMinor > 0n) {
    lines.push({ accountCode: NOMINAL_CODES.BANK_LC_CHARGES, description: `${params.lcNumber} settlement charges`, debitBaseMinor: params.calc.bankChargesMinor, creditBaseMinor: 0n, businessUnitId: params.businessUnitId });
  }

  if (params.calc.excessMarginRefundMinor > 0n) {
    lines.push({ accountCode: params.bankCode, description: `${params.lcNumber} excess margin refund`, debitBaseMinor: params.calc.excessMarginRefundMinor, creditBaseMinor: 0n, businessUnitId: params.businessUnitId, cashSettledAt: settledIso });
  }

  if (params.marginDepositMinor > 0n) {
    lines.push({ accountCode: NOMINAL_CODES.LC_MARGIN_DEPOSIT, description: `${params.lcNumber} release margin`, debitBaseMinor: 0n, creditBaseMinor: params.marginDepositMinor, businessUnitId: params.businessUnitId, partyType: 'supplier', partyId: params.supplierId });
  }

  if (params.calc.netBankOutflowMinor > 0n) {
    lines.push({ accountCode: params.bankCode, description: `${params.lcNumber} net bank settlement`, debitBaseMinor: 0n, creditBaseMinor: params.calc.netBankOutflowMinor, businessUnitId: params.businessUnitId, cashSettledAt: settledIso });
  }

  if (params.calc.fxGainMinor > 0n) {
    lines.push({ accountCode: NOMINAL_CODES.FX_REALIZED_GAIN, description: `${params.lcNumber} FX gain`, debitBaseMinor: 0n, creditBaseMinor: params.calc.fxGainMinor, businessUnitId: params.businessUnitId });
  }

  return lines;
}
