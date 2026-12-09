import { describe, expect, it } from 'vitest';
import type { ReceivePlan } from './receive-payment-plan';
import { isReceiveReady } from './receive-payment-ready';
import type { ReceiveFormValues } from './receive-payment-request';

const values: ReceiveFormValues = {
  customerId: 'cust-1', paymentDate: '2026-12-09', amount: '500', wht: '', method: 'cash', bankCode: '', chequeNo: '', chequeBank: '',
  chequeDate: '', notes: '', splitMode: 'pro_rata',
};
const covered: ReceivePlan = { appliedMinor: 50000n, surplusMinor: 0n, allocations: [], divisions: [], picksExceedAmount: false };
const surplus: ReceivePlan = { ...covered, surplusMinor: 10000n };

describe('isReceiveReady post-dated cheques', () => {
  const cheque = { ...values, method: 'cheque' as const, bankCode: '120101', chequeNo: 'CH-1', chequeBank: 'HBL' };
  const base = { plan: covered, route: 'pdc' as const, keepAdvance: false };

  it('refuses withholding tax or picked bills', () => {
    expect(isReceiveReady({ ...base, values: cheque })).toBe(true);
    expect(isReceiveReady({ ...base, values: { ...cheque, wht: '50' } })).toBe(false);
    expect(isReceiveReady({ ...base, values: cheque, hasPicks: true })).toBe(false);
  });
});

describe('isReceiveReady split mode', () => {
  it('waits for the organization split mode', () => {
    const plain = { plan: covered, route: 'tranche' as const, keepAdvance: false };

    expect(isReceiveReady({ ...plain, values, splitKnown: false })).toBe(false);
    expect(isReceiveReady({ ...plain, values })).toBe(true);
  });
});

describe('isReceiveReady', () => {
  it('needs a customer and a positive amount', () => {
    expect(isReceiveReady({ values, plan: covered, route: 'tranche', keepAdvance: false })).toBe(true);
    expect(isReceiveReady({ values: { ...values, customerId: '' }, plan: covered, route: 'tranche', keepAdvance: false })).toBe(false);
    expect(isReceiveReady({ values: { ...values, amount: '0' }, plan: covered, route: 'tranche', keepAdvance: false })).toBe(false);
  });

  it('blocks a surplus until Keep as advance is chosen', () => {
    expect(isReceiveReady({ values, plan: surplus, route: 'tranche', keepAdvance: false })).toBe(false);
    expect(isReceiveReady({ values, plan: surplus, route: 'tranche', keepAdvance: true })).toBe(true);
  });

  it('needs a bank account for bank and cheque receipts', () => {
    expect(isReceiveReady({ values: { ...values, method: 'bank' }, plan: covered, route: 'tranche', keepAdvance: false })).toBe(false);
    expect(isReceiveReady({ values: { ...values, method: 'bank', bankCode: '120101' }, plan: covered, route: 'tranche', keepAdvance: false })).toBe(true);
  });

  it('needs cheque number and bank for a cheque', () => {
    const cheque = { ...values, method: 'cheque' as const, bankCode: '120101' };

    expect(isReceiveReady({ values: cheque, plan: covered, route: 'tranche', keepAdvance: false })).toBe(false);
    expect(isReceiveReady({ values: { ...cheque, chequeNo: 'CH-1', chequeBank: 'HBL' }, plan: covered, route: 'pdc', keepAdvance: false })).toBe(true);
  });

  it('rejects an over-allocated pick', () => {
    expect(isReceiveReady({ values, plan: { ...covered, picksExceedAmount: true }, route: 'tranche', keepAdvance: false })).toBe(false);
  });
});
