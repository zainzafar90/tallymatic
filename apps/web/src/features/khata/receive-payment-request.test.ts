import { describe, expect, it } from 'vitest';
import type { ReceivePlan } from './receive-payment-plan';
import { buildReceiveRequest, type ReceiveFormValues } from './receive-payment-request';

const values: ReceiveFormValues = {
  customerId: 'cust-1',
  paymentDate: '',
  amount: '5280',
  wht: '0',
  method: 'cash',
  bankCode: '',
  chequeNo: '',
  chequeBank: '',
  chequeDate: '',
  notes: '',
  splitMode: 'pro_rata',
};

const plan: ReceivePlan = {
  appliedMinor: 528000n,
  surplusMinor: 0n,
  allocations: [{ invoiceId: 'inv-old', amountMajor: '5280.00' }],
  divisions: [],
  picksExceedAmount: false,
};

const advancePlan: ReceivePlan = { ...plan, appliedMinor: 0n, surplusMinor: 528000n, allocations: [] };

describe('buildReceiveRequest', () => {
  it('posts cash through the tranche endpoint with oldest-first allocations', () => {
    const request = buildReceiveRequest(values, plan, '2026-12-09');

    expect(request.route).toBe('tranche');
    expect(request.body).toMatchObject({ paymentMode: 'cash', invoiceAllocations: plan.allocations, whtMajor: undefined });
  });

  it('holds the amount as advance only when no bill is applied', () => {
    const request = buildReceiveRequest(values, advancePlan, '2026-12-09');

    expect(request.body).toMatchObject({ holdAsAdvance: true, invoiceAllocations: undefined });
  });

  it('creates a PDC for a cheque dated after today', () => {
    const cheque = { ...values, method: 'cheque' as const, bankCode: '120101', chequeNo: 'CH-77', chequeBank: 'HBL', chequeDate: '2026-12-30' };
    const request = buildReceiveRequest(cheque, plan, '2026-12-09');

    expect(request).toEqual({
      route: 'pdc',
      body: {
        direction: 'PDCR',
        partyId: 'cust-1',
        bankAccountCode: '120101',
        issuingBankName: 'HBL',
        chequeNumber: 'CH-77',
        chequeDate: '2026-12-30',
        depositDate: '2026-12-30',
        amountMajor: '5280',
      },
    });
  });

  it('posts a cheque dated today as a bank receipt', () => {
    const cheque = { ...values, method: 'cheque' as const, bankCode: '120101', chequeNo: 'CH-77', chequeBank: 'HBL', chequeDate: '2026-12-09' };
    const request = buildReceiveRequest(cheque, plan, '2026-12-09');

    expect(request.route).toBe('tranche');
    expect(request.body).toMatchObject({ paymentMode: 'cheque', bankAccountCode: '120101', reference: 'Cheque CH-77 HBL' });
  });

  it('sends withholding tax only when above zero', () => {
    const request = buildReceiveRequest({ ...values, wht: '100' }, plan, '2026-12-09');

    expect(request.body).toMatchObject({ whtMajor: '100' });
  });

  it('uses an explicit paymentDate when backdated', () => {
    const request = buildReceiveRequest({ ...values, paymentDate: '2026-12-07' }, plan, '2026-12-09');

    expect(request.route).toBe('tranche');
    expect(request.body).toMatchObject({ paymentDate: '2026-12-07' });
  });
});
