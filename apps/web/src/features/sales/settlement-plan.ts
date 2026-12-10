import { minorToDecimalString, toMinor } from '@tezaccount/shared';
import { resolvePayAccount } from './payment-method-account';

export type Settlement = 'now' | 'later';

export interface SettlementInput {
  settlement: Settlement;
  typedAmount: string;
  total: number;
  mode: string;
  bank: string;
}

export type SettlementPlan =
  | { kind: 'none' }
  | { kind: 'missing-bank' }
  | { kind: 'pay'; amountMajor: string; paymentMode: string; accountCode: string };

export function settlementAmountMajor(settlement: Settlement, typedAmount: string, total: number): string {
  if (settlement === 'later') {
    return '';
  }

  const typed = typedAmount.trim();

  if (typed) {
    return Number(typed) > 0 ? typed : '';
  }

  const minor = total > 0 ? toMinor(total) : 0n;

  return minor > 0n ? minorToDecimalString(minor) : '';
}

export function planSettlement(input: SettlementInput): SettlementPlan {
  const amountMajor = settlementAmountMajor(input.settlement, input.typedAmount, input.total);

  if (!amountMajor) {
    return { kind: 'none' };
  }

  const accountCode = resolvePayAccount(input.mode, input.bank);

  if (!accountCode) {
    return { kind: 'missing-bank' };
  }

  return { kind: 'pay', amountMajor, paymentMode: input.mode, accountCode };
}
