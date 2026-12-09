import { describe, expect, it } from 'vitest';
import { EMPTY_POS_DRAFT } from './pos-cart-storage';
import { buildPosCheckoutPayload } from './pos-checkout-payload';
import { computePosCartTotals } from './pos-cart-totals';

const line = { productId: 'p', name: 'Cable', unitPrice: 30, qty: 1 };

describe('pos cart totals', () => {
  it('matches accounting-core for a 2.55% discount', () => {
    expect(computePosCartTotals([line], 'pct', '2.55', 0)).toMatchObject({ discount: 0.77, total: 29.23 });
  });

  it('splits a flat discount across lines and caps it at the subtotal', () => {
    const lines = [line, { ...line, productId: 'q', unitPrice: 10.1 }];

    expect(computePosCartTotals(lines, 'amount', '1', 0)).toMatchObject({ subtotal: 40.1, discount: 1, total: 39.1 });
    expect(computePosCartTotals(lines, 'amount', '999', 0).total).toBe(0);
  });

  it('treats a flat discount with more than 2 decimals as none, same as the payload', () => {
    expect(computePosCartTotals([line], 'amount', '1.005', 0)).toMatchObject({ discount: 0, total: 30 });
    expect(buildPosCheckoutPayload({ ...EMPTY_POS_DRAFT, discountValue: '1.005' }, [line], '2026-12-09', 'id').discountValue).toBeUndefined();
    expect(buildPosCheckoutPayload({ ...EMPTY_POS_DRAFT, discountValue: '1.5' }, [line], '2026-12-09', 'id').discountValue).toBe(1.5);
  });

  it('adds tax after discount', () => {
    expect(computePosCartTotals([line], 'amount', '10', 18).total).toBe(23.6);
  });
});
