import { describe, expect, it } from 'vitest';
import type { BillExpRow, BillProdRow } from './supplier-bill-lines-section';
import { hasPartialBillRows } from './supplier-bill-row-validation';

const blankProd: BillProdRow = { key: 'p', productId: '', qty: '1', unitCost: '', taxRatePct: '0', lotCode: '', warrantyDays: '90' };
const blankExp: BillExpRow = { key: 'e', accountCode: '', description: '', amount: '', taxRatePct: '0' };

describe('hasPartialBillRows', () => {
  it('ignores untouched rows', () => {
    expect(hasPartialBillRows([blankProd], [blankExp])).toBe(false);
  });

  it('flags a product row with a product but no cost', () => {
    expect(hasPartialBillRows([{ ...blankProd, productId: 'x' }], [])).toBe(true);
  });

  it('flags a cost with no product', () => {
    expect(hasPartialBillRows([{ ...blankProd, unitCost: '5' }], [])).toBe(true);
  });

  it('flags an expense row missing its account', () => {
    expect(hasPartialBillRows([], [{ ...blankExp, description: 'rent', amount: '10' }])).toBe(true);
  });

  it('accepts complete rows', () => {
    expect(hasPartialBillRows([{ ...blankProd, productId: 'x', unitCost: '5' }], [])).toBe(false);
  });
});
