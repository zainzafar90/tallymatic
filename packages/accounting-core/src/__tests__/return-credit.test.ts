import { describe, expect, it } from 'vitest';
import { projectReturn, prorateReturnMinor } from '../return-credit.js';

describe('Sales returns and Claims', () => {
  it('allocates the last minor unit once and handles fractional quantities', () => {
    const credits = [0n, 1n, 2n].map(prior => prorateReturnMinor(10000n, 30000n, 10000n, prior * 10000n));

    expect(credits).toEqual([3333n, 3334n, 3333n]);
    expect(prorateReturnMinor(10001n, 10000n, 5000n)).toBe(5001n);
    expect(prorateReturnMinor(10001n, 10000n, 5000n, 5000n)).toBe(5000n);
  });

  it('distinguishes a Customer credit, a cross-unit offset and a cash refund', () => {
    const input = {
      amount: 90000n, invoiceDue: 230000n, customerBalance: 630000n, unitDue: 90000n, crossOffset: false, refundCash: false,
    };

    expect(projectReturn(input)).toMatchObject({ invoiceAfter: 140000n, customerAfter: 540000n });
    expect(projectReturn({ ...input, unitDue: 0n })).toMatchObject({ invoiceAfter: 230000n, customerAfter: 540000n, surplus: 90000n });
    expect(projectReturn({ ...input, unitDue: 0n, crossOffset: true })).toMatchObject({ invoiceAfter: 140000n, customerAfter: 540000n });
    expect(projectReturn({ ...input, unitDue: 0n, refundCash: true })).toMatchObject({ invoiceAfter: 230000n, customerAfter: 630000n });
  });
});
