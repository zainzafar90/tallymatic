import { describe, expect, it } from 'vitest';
import { buildInlineReceipt, buildInvoiceLines } from './invoice-post-payload';
import { createEmptySalesLine } from './sales-lines/sales-line-draft.reducer';

const line = (patch: Partial<ReturnType<typeof createEmptySalesLine>>) => ({ ...createEmptySalesLine('k'), ...patch });

describe('buildInvoiceLines', () => {
  it('drops rows without a product or quantity', () => {
    expect(buildInvoiceLines([line({}), line({ productId: 'p1', qty: '0' })], () => 10)).toEqual([]);
  });

  it('omits the rate when it equals the catalog price and keeps a changed rate', () => {
    const [same, changed] = buildInvoiceLines(
      [line({ productId: 'p1', unitPrice: '100' }), line({ productId: 'p1', unitPrice: '95' })],
      () => 100
    );

    expect(same?.unitPriceMajor).toBeUndefined();
    expect(changed?.unitPriceMajor).toBe('95');
  });
});

describe('buildInlineReceipt', () => {
  it('sends nothing for credit and a cash receipt for cash', () => {
    expect(buildInlineReceipt({ kind: 'none' })).toBeUndefined();
    expect(buildInlineReceipt({ kind: 'pay', amountMajor: '10.00', paymentMode: 'cash', accountCode: '230901' })).toEqual({
      amountMajor: '10.00', paymentMode: 'cash', bankAccountCode: '230901',
    });
  });
});
