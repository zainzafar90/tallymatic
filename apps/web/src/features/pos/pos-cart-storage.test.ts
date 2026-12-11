import { beforeEach, describe, expect, it } from 'vitest';
import { stubBrowserStorage } from './pos-memory-storage';
import { EMPTY_POS_DRAFT, loadPosCart, newSaleDraft, reuseOrCreateClientOfflineId, savePosCart, type PersistedPosCart } from './pos-cart-storage';

const cart = [{ productId: 'p', name: 'Cable', unitPrice: 5, qty: 2 }];

const saved: PersistedPosCart = {
  cart,
  clientOfflineId: 'pos-1',
  draft: {
    customerId: 'c1',
    customerName: 'Bilal Traders',
    customerCreditLimit: 50000,
    priceListId: '',
    bankAccountCode: 'bank-1',
    saleType: 'paid',
    paymentMode: 'bank',
    taxRatePct: 18,
    discountType: 'pct',
    discountValue: '2.55',
    tendered: '20',
    notes: '',
  },
  submitted: {
    summaryTotal: 9.5,
    branchId: 'branch-2',
    payload: {
      saleDate: '2026-12-09',
      paymentMode: 'bank',
      clientOfflineId: 'pos-1',
      customerId: 'c1',
      discountType: 'pct',
      discountValue: 2.55,
      lines: [{ productId: 'p', qty: 2, taxRatePct: 18 }],
    },
  },
};

beforeEach(() => {
  stubBrowserStorage();
});

describe('pos cart storage', () => {
  it('restores the whole checkout snapshot for the same org only', () => {
    savePosCart('o1', saved);

    expect(loadPosCart('o1')).toEqual(saved);
    expect(loadPosCart('o2').cart).toEqual([]);
    expect(loadPosCart('o2').submitted).toBeNull();
  });

  it('falls back to an empty cart on corrupt data', () => {
    window.sessionStorage.setItem('tezaccount_pos_cart_v2:o1', '{nope');

    expect(loadPosCart('o1').cart).toEqual([]);
  });

  it('carries a v1 cart and its retry id into v2 and deletes the v1 key', () => {
    window.sessionStorage.setItem('tezaccount_pos_cart_v1:o1', JSON.stringify({ cart, clientOfflineId: 'pos-old' }));

    expect(loadPosCart('o1')).toMatchObject({ cart, clientOfflineId: 'pos-old', submitted: null });
    expect(window.sessionStorage.getItem('tezaccount_pos_cart_v1:o1')).toBeNull();
  });

  it('keeps the branch a submitted sale was frozen at and defaults old ones to none', () => {
    savePosCart('o1', saved);

    expect(loadPosCart('o1').submitted?.branchId).toBe('branch-2');

    const legacy = { summaryTotal: 9.5, payload: saved.submitted?.payload };

    window.sessionStorage.setItem('tezaccount_pos_cart_v2:o1', JSON.stringify({ ...saved, submitted: legacy }));

    expect(loadPosCart('o1').submitted?.branchId).toBeNull();
  });

  it('reuses the cart id on retry and only creates one when none exists', () => {
    const first = reuseOrCreateClientOfflineId(null);

    expect(reuseOrCreateClientOfflineId(first)).toBe(first);
    expect(reuseOrCreateClientOfflineId(null)).not.toBe(first);
  });
});

describe('newSaleDraft', () => {
  it('clears customer, payment and amounts but keeps counter settings', () => {
    const next = newSaleDraft({ ...saved.draft, paymentMode: 'card', saleType: 'credit', tendered: '50', discountValue: '5' });

    expect(next).toEqual({
      ...EMPTY_POS_DRAFT,
      bankAccountCode: saved.draft.bankAccountCode,
      taxRatePct: saved.draft.taxRatePct,
      discountType: saved.draft.discountType,
    });
  });
});
