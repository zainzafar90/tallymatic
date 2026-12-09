import type { PosCartLine } from './pos-cart-panel';

export interface PosCartTotals {
  parsedDiscount: number;
  subtotal: number;
  discount: number;
  total: number;
}

export function computePosCartTotals(
  cart: PosCartLine[],
  discountType: 'amount' | 'pct',
  discountValue: string,
  taxRatePct: number
): PosCartTotals {
  const subtotalMinor = cart.reduce((sum, item) => sum + Math.round(item.unitPrice * item.qty * 100), 0);
  const parsedDiscount = Math.max(0, Number(discountValue) || 0);
  const discountMinor = discountType === 'pct'
    ? Math.round((subtotalMinor * Math.min(parsedDiscount, 100)) / 100)
    : Math.min(subtotalMinor, Math.round(parsedDiscount * 100));
  const taxableMinor = Math.max(0, subtotalMinor - discountMinor);
  const taxMinor = Math.floor((taxableMinor * Math.round(taxRatePct * 100) + 5000) / 10000);

  return {
    parsedDiscount,
    subtotal: subtotalMinor / 100,
    discount: discountMinor / 100,
    total: (taxableMinor + taxMinor) / 100,
  };
}
