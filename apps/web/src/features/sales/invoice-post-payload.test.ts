import { describe, expect, it } from 'vitest';
import { buildInlineReceipt, buildInvoiceLines, previewLinesOf } from './invoice-post-payload';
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
    expect(posted).toEqual(previewLinesOf(rows).map((l) => l.unitPriceMajor));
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
