import { describe, expect, it } from 'vitest';
import type { PosCartLine } from './pos-cart-panel';
import { applyCustomerPriceRates } from './use-pos-customer-prices';

describe('applyCustomerPriceRates', () => {
  const catalogCart: PosCartLine[] = [
    { productId: 'p1', name: 'OLED Panel', unitPrice: 12000, qty: 2 },
    { productId: 'p2', name: 'Battery', unitPrice: 1800, qty: 1 },
  ];

  it('replaces catalog unit prices with customer dealer price list rates', () => {
    const priced = applyCustomerPriceRates(catalogCart, { p1: 10500 });

    expect(priced[0]?.unitPrice).toBe(10500);
    expect(priced[1]?.unitPrice).toBe(1800);
    expect(catalogCart[0]?.unitPrice).toBe(12000);
  });

  it('returns the original cart reference when no overrides apply', () => {
    expect(applyCustomerPriceRates(catalogCart, undefined)).toBe(catalogCart);
    expect(applyCustomerPriceRates(catalogCart, {})).toBe(catalogCart);
    expect(applyCustomerPriceRates(catalogCart, { p1: 12000 })).toBe(catalogCart);
  });
});
