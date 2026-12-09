import { describe, expect, it } from 'vitest';
import { CASH_ACCOUNT_CODE } from './payment-method-account';
import { planSettlement } from './settlement-plan';

const base = { typedAmount: '', total: 1250.5, mode: 'cash', bank: '' };

describe('planSettlement', () => {
  it('credit leaves nothing received', () => {
    expect(planSettlement({ ...base, settlement: 'later' })).toEqual({ kind: 'none' });
    expect(planSettlement({ ...base, settlement: 'later', typedAmount: '500' })).toEqual({ kind: 'none' });
  });

  it('cash posts the full total into the cash nominal', () => {
    expect(planSettlement({ ...base, settlement: 'now' })).toEqual({
      kind: 'pay', amountMajor: '1250.50', paymentMode: 'cash', accountCode: CASH_ACCOUNT_CODE,
    });
  });

  it('cash settles the exact total without rounding to whole rupees', () => {
    expect(planSettlement({ ...base, settlement: 'now', total: 100.4 })).toMatchObject({ kind: 'pay', amountMajor: '100.40' });
  });

  it('a typed part payment overrides the full total', () => {
    expect(planSettlement({ ...base, settlement: 'now', typedAmount: '400' })).toMatchObject({ kind: 'pay', amountMajor: '400' });
  });

  it('bank without an explicit account never falls back to cash', () => {
    expect(planSettlement({ ...base, settlement: 'now', mode: 'bank_transfer' })).toEqual({ kind: 'missing-bank' });
    expect(planSettlement({ ...base, settlement: 'now', mode: 'bank_transfer', bank: '230902' })).toMatchObject({
      kind: 'pay', accountCode: '230902',
    });
  });

  it('a zero total pays nothing', () => {
    expect(planSettlement({ ...base, settlement: 'now', total: 0 })).toEqual({ kind: 'none' });
  });
});
