import { describe, expect, it } from 'vitest';
import { postedReceiptRowsSchema, receiptRowsSchema } from '@tezaccount/shared';

const customerId = '86a6584c-07ea-4335-b0a4-1d8e3dfe20f2';
const row = { customerId, amountMajor: '12.30' };
const input = { paymentDate: '2026-03-01', allowAdvance: false, rows: [row] };

describe('Receipt by Rows contracts', () => {
  it('accepts exact positive decimal strings and limits each batch to 50 rows', () => {
    expect(receiptRowsSchema.parse(input)).toEqual(input);

    for (const amountMajor of [0, 1.1, '0.00', '1.005', '-3', '.1', '1e5', '1000000000000', '1,000', '']) {
      expect(receiptRowsSchema.safeParse({ ...input, rows: [{ ...row, amountMajor }] }).success).toBe(false);
    }

    for (const size of [0, 1, 50, 51]) {
      expect(receiptRowsSchema.safeParse({ ...input, rows: Array.from({ length: size }, () => row) }).success)
        .toBe(size > 0 && size <= 50);
    }
  });

  it('rejects missing advance consent, client-supplied tenant fields and incomplete acknowledgements', () => {
    expect(receiptRowsSchema.safeParse({ ...input, allowAdvance: undefined }).success).toBe(false);
    expect(receiptRowsSchema.safeParse({ ...input, rows: [{ ...row, organizationId: customerId }] }).success).toBe(false);
    expect(receiptRowsSchema.safeParse({ ...input, actorId: customerId }).success).toBe(false);
    expect(postedReceiptRowsSchema.safeParse({}).success).toBe(false);
    expect(postedReceiptRowsSchema.safeParse({ batchId: customerId, totalMinor: '1230', receipts: [] }).success).toBe(false);
  });
});
