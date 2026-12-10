import { calculateDocumentLine } from '@tezaccount/accounting-core';
import { minorToNumber, pctToBps, toMinor, type MinorUnits } from '@tezaccount/shared';
import type { PosCartLine } from './pos-cart-panel';

export interface PosCartTotals {
  parsedDiscount: number;
  subtotal: number;
  discount: number;
  total: number;
}

function linePricing(line: PosCartLine, taxBps: number, discount: { bps?: number; minor?: MinorUnits }) {
  return calculateDocumentLine({
    qty: line.qty,
    unitPriceMinor: toMinor(line.unitPrice),
    itemDiscountBps: 0,
    customerDiscountBps: 0,
    explicitLineDiscountBps: discount.bps,
    explicitDiscountMinor: discount.minor,
    taxRateBps: taxBps,
  });
}

function compareRemainders(a: { idx: number; rem: bigint }, b: { idx: number; rem: bigint }): number {
  if (a.rem === b.rem) {
    return a.idx - b.idx;
  }

  return b.rem > a.rem ? 1 : -1;
}

/* Same largest-remainder split as the API */
function splitDiscount(totalMinor: MinorUnits, grosses: MinorUnits[]): MinorUnits[] {
  const grossSum = grosses.reduce((acc, g) => acc + g, 0n);

  if (grossSum === 0n || totalMinor === 0n) {
    return grosses.map(() => 0n);
  }

  const shares = grosses.map((g) => (totalMinor * g) / grossSum);
  const byRemainder = grosses.map((g, idx) => ({ idx, rem: (totalMinor * g) % grossSum })).sort(compareRemainders);
  let leftover = totalMinor - shares.reduce((acc, s) => acc + s, 0n);

  for (const { idx } of byRemainder) {
    const gross = grosses[idx] ?? 0n;
    const share = shares[idx] ?? 0n;

    if (leftover > 0n && share < gross) {
      shares[idx] = share + 1n;
      leftover -= 1n;
    }
  }

  return shares;
}

export function parseFlatDiscountMinor(value: string): MinorUnits {
  const trimmed = value.trim();

  return /^\d+(\.\d{1,2})?$/.test(trimmed) ? toMinor(trimmed) : 0n;
}

function flatDiscountMinor(type: 'amount' | 'pct', value: string, subtotalMinor: MinorUnits): MinorUnits {
  if (type !== 'amount') {
    return 0n;
  }

  const wanted = parseFlatDiscountMinor(value);

  return wanted > subtotalMinor ? subtotalMinor : wanted;
}

export function computePosCartTotals(
  cart: PosCartLine[],
  discountType: 'amount' | 'pct',
  discountValue: string,
  taxRatePct: number
): PosCartTotals {
  const parsedDiscount = Math.max(0, Number(discountValue) || 0);
  const taxBps = pctToBps(taxRatePct);
  const grosses = cart.map((line) => linePricing(line, 0, {}).grossMinor);
  const subtotalMinor = grosses.reduce((acc, g) => acc + g, 0n);
  const shares = splitDiscount(flatDiscountMinor(discountType, discountValue, subtotalMinor), grosses);
  const pctBps = pctToBps(Math.min(parsedDiscount, 100));
  const lines = cart.map((line, idx) =>
    linePricing(line, taxBps, discountType === 'pct' ? { bps: pctBps } : { minor: shares[idx] ?? 0n })
  );
  const discountMinor = lines.reduce((acc, l) => acc + l.discountMinor, 0n);
  const totalMinor = lines.reduce((acc, l) => acc + l.netTotalMinor, 0n);

  return {
    parsedDiscount,
    subtotal: minorToNumber(subtotalMinor),
    discount: minorToNumber(discountMinor),
    total: minorToNumber(totalMinor),
  };
}
