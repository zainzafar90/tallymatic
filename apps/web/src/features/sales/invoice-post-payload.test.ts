import { describe, expect, it } from 'vitest';
import { buildInlineReceipt, buildInvoiceLines, checkInvoicePost, receiptMinor, type InvoicePostCheckInput } from './invoice-post-payload';
import { createEmptySalesLine } from './sales-lines/sales-line-draft.reducer';

const line = (patch: Partial<ReturnType<typeof createEmptySalesLine>>) => ({ ...createEmptySalesLine('k'), ...patch });

describe('buildInvoiceLines', () => {
  it('drops rows without a product or quantity', () => {
    expect(buildInvoiceLines([line({}), line({ productId: 'p1', qty: '0' })])).toEqual([]);
  });

  it('sends every typed rate, even one equal to the catalog price', () => {
    const rows = [line({ productId: 'p1', unitPrice: '100' }), line({ productId: 'p1', unitPrice: '' })];
    const posted = buildInvoiceLines(rows).map((l) => l.unitPriceMajor);

    expect(posted).toEqual(['100', undefined]);
  });
});

describe('buildInlineReceipt', () => {
  it('sends nothing for credit and a cash receipt for cash, forwarding notes', () => {
    expect(buildInlineReceipt({ kind: 'none' })).toBeUndefined();
    expect(buildInlineReceipt({ kind: 'pay', amountMajor: '10.00', paymentMode: 'cash', accountCode: '230901' })).toEqual({
      amountMajor: '10.00', paymentMode: 'cash', bankAccountCode: '230901',
    });
    expect(buildInlineReceipt({ kind: 'pay', amountMajor: '10.00', paymentMode: 'cash', accountCode: '230901' }, '  tauheed cash  ')).toEqual({
      amountMajor: '10.00', paymentMode: 'cash', bankAccountCode: '230901', notes: 'tauheed cash',
    });
  });
});

const cash = { id: '1', bank: '', mode: 'cash', amount: '0.10', notes: '  first  ' };
const bank = { id: '2', bank: 'bank', mode: 'bank_transfer', amount: '0.20', notes: 'last' };
const draft: InvoicePostCheckInput = {
  customerId: 'customer', lines: [{ ...createEmptySalesLine('1'), productId: 'product' }], settlement: 'now',
  expectedTotalMinor: '30', receipts: [cash, bank],
};

describe('Inline Sales Invoice receipts', () => {
  it('keeps monetary sums exact, preserves order and excludes stale Cash fields from Credit', () => {
    expect(receiptMinor(draft.receipts)).toBe(30n);
    expect(checkInvoicePost(draft)).toMatchObject({
      ok: true,
      payments: [
        { amountMajor: '0.10', paymentMode: 'cash', notes: 'first' },
        { amountMajor: '0.20', paymentMode: 'bank_transfer', bankAccountCode: 'bank', notes: 'last' },
      ],
    });
    expect(checkInvoicePost({ ...draft, settlement: 'later' })).toEqual({ ok: true, payments: [], expectedTotalMinor: '30' });
    expect(checkInvoicePost({ ...draft, receipts: [{ ...cash, amount: '' }] })).toMatchObject({
      ok: true, payments: [{ amountMajor: '0.30' }],
    });
  });

  it('requires current totals, valid amounts and a destination for each transfer', () => {
    const check = (overrides: Partial<InvoicePostCheckInput>, errorKey: string) => {
      expect(checkInvoicePost({ ...draft, ...overrides })).toEqual({ ok: false, errorKey });
    };

    check({ expectedTotalMinor: undefined }, 'newInvoice.totalUpdating');
    check({ expectedTotalMinor: undefined, settlement: 'later' }, 'newInvoice.totalUpdating');
    check({ expectedTotalMinor: undefined, receipts: [cash] }, 'newInvoice.totalUpdating');
    check({ receipts: [cash, { ...bank, bank: '' }] }, 'inlineReceipt.selectBank');
    check({ receipts: [cash, { ...bank, amount: '0.21' }] }, 'inlineReceipt.excess');

    for (const amount of ['', '0', '-1', '0.001', '1e2']) {
      check({ receipts: [cash, { ...bank, amount }] }, 'inlineReceipt.invalidAmount');
    }
  });

  it('preserves the last minor unit on a full Cash settlement', () => {
    expect(checkInvoicePost({ ...draft, expectedTotalMinor: '9007199254740993', receipts: [{ ...cash, amount: '' }] })).toMatchObject({
      ok: true, expectedTotalMinor: '9007199254740993', payments: [{ amountMajor: '90071992547409.93' }],
    });
  });
});
