import { describe, expect, it } from 'vitest';
import type { PosCartLine } from './pos-cart-panel';
import { applyCustomerPriceRates } from './use-pos-customer-prices';

describe('applyCustomerPriceRates', () => {
  const catalogCart: PosCartLine[] = [
    { productId: 'p1', name: 'OLED Panel', unitPrice: 12000, qty: 2, unitPriceMinor: '1200000', defaultDiscountBps: 0 },
    { productId: 'p2', name: 'Battery', unitPrice: 1800, qty: 1 },
  ];

  it('replaces the selected SKUs with exact Customer prices and applicable discounts', () => {
    const priced = applyCustomerPriceRates(catalogCart, { p1: { unitPriceMinor: '1050000', defaultDiscountBps: 1000 } });

    expect(priced[0]).toMatchObject({ unitPrice: 10500, unitPriceMinor: '1050000', defaultDiscountBps: 1000 });
    expect(priced[1]?.unitPrice).toBe(1800);
    expect(catalogCart[0]?.unitPrice).toBe(12000);
  });

  it('returns the original cart reference when no overrides apply', () => {
    expect(applyCustomerPriceRates(catalogCart, undefined)).toBe(catalogCart);
    expect(applyCustomerPriceRates(catalogCart, {})).toBe(catalogCart);
    expect(applyCustomerPriceRates(catalogCart, { p1: { unitPriceMinor: '1200000', defaultDiscountBps: 0 } })).toBe(catalogCart);
  });

  it('retains a discount-only change at the same price', () => {
    const priced = applyCustomerPriceRates(catalogCart, { p1: { unitPriceMinor: '1200000', defaultDiscountBps: 1500 } });

    expect(priced[0]?.defaultDiscountBps).toBe(1500);
  });
});
