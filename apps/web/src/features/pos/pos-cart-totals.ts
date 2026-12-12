import { calculateDocumentLine, splitPosDiscount } from '@tezaccount/accounting-core';
import { minorStringToBigInt, minorToNumber, pctToBps, toMinor, type MinorUnits, type PosQuote } from '@tezaccount/shared';
import type { PosCartLine } from './pos-cart-panel';

export interface PosCartTotals {
  quote: PosQuote;
  subtotal: number;
  discount: number;
  total: number;
}

function linePricing(line: PosCartLine, taxBps: number, discount: { bps?: number; minor?: MinorUnits }) {
  const unitPriceMinor = line.unitPriceMinor === undefined ? toMinor(line.unitPrice) : minorStringToBigInt(line.unitPriceMinor);
  const amounts = calculateDocumentLine({
    qty: line.qty,
    unitPriceMinor,
    itemDiscountBps: line.defaultDiscountBps ?? 0,
    customerDiscountBps: 0,
    explicitLineDiscountBps: discount.bps,
    explicitDiscountMinor: discount.minor,
    taxRateBps: taxBps,
  });

  return { ...amounts, productId: line.productId, unitPriceMinor };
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
  taxRatePct: number,
  priceListId: string | null = null
): PosCartTotals {
  const parsedDiscount = Math.max(0, Number(discountValue) || 0);
  const taxBps = pctToBps(taxRatePct);
  const grosses = cart.map((line) => linePricing(line, 0, {}).grossMinor);
  const subtotalMinor = grosses.reduce((acc, g) => acc + g, 0n);
  const flat = flatDiscountMinor(discountType, discountValue, subtotalMinor);
  const shares = flat > 0n ? splitPosDiscount(flat, grosses) : [];
  const pctBps = pctToBps(Math.min(parsedDiscount, 100));
  const lines = cart.map((line, idx) =>
    linePricing(line, taxBps, discountType === 'pct' && parsedDiscount > 0 ? { bps: pctBps } : { minor: shares[idx] })
  );
  const discountMinor = lines.reduce((acc, l) => acc + l.discountMinor, 0n);
  const totalMinor = lines.reduce((acc, l) => acc + l.netTotalMinor, 0n);

  return {
    quote: {
      priceListId,
      totalMinor: totalMinor.toString(),
      lines: lines.map((line) => ({
        productId: line.productId,
        unitPriceMinor: line.unitPriceMinor.toString(),
        discountMinor: line.discountMinor.toString(),
        lineTotalMinor: line.netTotalMinor.toString(),
      })),
    },
    subtotal: minorToNumber(subtotalMinor),
    discount: minorToNumber(discountMinor),
    total: minorToNumber(totalMinor),
  };
}
