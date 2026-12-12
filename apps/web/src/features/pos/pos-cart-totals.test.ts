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

describe('accepted POS prices', () => {
  const dealer = { ...line, unitPrice: 850, unitPriceMinor: '85000', defaultDiscountBps: 1000 };

  it('applies the resolved discount only when no positive counter discount was submitted', () => {
    for (const value of ['', '0']) {
      expect(computePosCartTotals([dealer], 'pct', value, 0, 'tier').quote).toEqual({
        priceListId: 'tier', totalMinor: '76500',
        lines: [{ productId: 'p', unitPriceMinor: '85000', discountMinor: '8500', lineTotalMinor: '76500' }],
      });
      expect(computePosCartTotals([dealer], 'amount', value, 0).total).toBe(765);
    }

    expect(computePosCartTotals([dealer], 'pct', '5', 0).total).toBe(807.5);
    expect(computePosCartTotals([dealer], 'amount', '10', 0).total).toBe(840);
    expect(computePosCartTotals([dealer], 'amount', '', 18).total).toBe(902.7);
    expect(computePosCartTotals([{ ...dealer, defaultDiscountBps: 0 }], 'amount', '', 0).total).toBe(850);
  });

  it('never maps an accepted price to a manual override', () => {
    const { quote } = computePosCartTotals([dealer], 'amount', '', 0);
    const online = buildPosCheckoutPayload(EMPTY_POS_DRAFT, [line], '2026-12-09', 'retry', false, quote);
    const offline = buildPosCheckoutPayload(EMPTY_POS_DRAFT, [line], '2026-12-09', 'queue', false, quote, true);

    expect(offline.capturedOffline).toBe(true);
    expect(online.capturedOffline).toBeUndefined();
    expect(online.acceptedQuote).toEqual(quote);
    expect(online.lines).toEqual([{ productId: 'p', qty: 1, taxRatePct: 0 }]);
  });
});
