import { describe, expect, it } from 'vitest';
import { billExpensesTotalMinor, billProductsTotalMinor } from './supplier-bill-total';
import type { BillExpRow, BillProdRow } from './supplier-bill-lines-section';

const prod = (patch: Partial<BillProdRow>): BillProdRow => ({
  key: 'k', productId: 'p1', qty: '1', unitCost: '', taxRatePct: '0', lotCode: '', warrantyDays: '90', ...patch,
});
const exp = (patch: Partial<BillExpRow>): BillExpRow => ({ key: 'e', accountCode: '710101', description: 'x', amount: '', taxRatePct: '0', ...patch });

describe('supplier bill totals', () => {
  it('adds product lines with tax in exact minor units', () => {
    expect(billProductsTotalMinor([prod({ qty: '3', unitCost: '100.10', taxRatePct: '18' })])).toBe(35435n);
  });

  it('ignores half-filled and invalid rows', () => {
    expect(billProductsTotalMinor([prod({ productId: '', unitCost: '5' }), prod({ unitCost: 'abc' }), prod({ qty: '0', unitCost: '5' })])).toBe(0n);
  });

  it('uses the document currency for both products and expenses', () => {
    expect(billProductsTotalMinor([prod({ unitCost: '100' })], 0)).toBe(100n);
    expect(billProductsTotalMinor([prod({ unitCost: '1.235' })], 3)).toBe(1235n);
    expect(billExpensesTotalMinor([exp({ amount: '0.005' })], 3)).toBe(5n);
  });

  it('adds expense lines with tax', () => {
    expect(billExpensesTotalMinor([exp({ amount: '1000', taxRatePct: '10' }), exp({ amount: '' })])).toBe(110000n);
  });
});
