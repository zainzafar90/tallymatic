import { mulBps, type CommissionTaxBasis, type MinorUnits } from '@tezaccount/shared';
import { AccountingValidationError } from './errors.js';

export interface LinePricingInput {
  qty: number;
  unitPriceMinor: MinorUnits;
  itemDiscountBps: number;
  customerDiscountBps: number;
  explicitLineDiscountBps?: number;
  explicitDiscountMinor?: MinorUnits;
  taxRateBps: number;
  taxInclusive?: boolean;
  commissionRateBps?: number;
  commissionTaxBasis?: CommissionTaxBasis;
}

export interface LinePricingResult {
  grossMinor: MinorUnits;
  appliedDiscountBps: number;
  discountSource: 'line_override' | 'customer_override' | 'item_default' | 'none';
  discountMinor: MinorUnits;
  taxableMinor: MinorUnits;
  taxMinor: MinorUnits;
  netTotalMinor: MinorUnits;
  commissionMinor: MinorUnits;
}

export function calculateDocumentLine(input: LinePricingInput): LinePricingResult {
  if (!Number.isFinite(input.qty) || input.qty <= 0) {
    throw new AccountingValidationError(`Line quantity must be strictly positive (received ${input.qty})`, 'INVALID_QTY');
  }

  if (input.unitPriceMinor < 0n) {
    throw new AccountingValidationError('Unit price cannot be negative', 'NEGATIVE_PRICE');
  }

  /* Scale qty 4dp for exact integer gross */
  const qtyScaled = BigInt(Math.round(input.qty * 10_000));
  const grossMinor = (input.unitPriceMinor * qtyScaled + 5_000n) / 10_000n;

  let appliedDiscountBps = 0;
  let discountSource: LinePricingResult['discountSource'] = 'none';

  if (input.explicitDiscountMinor !== undefined) {
    if (input.explicitDiscountMinor < 0n || input.explicitDiscountMinor > grossMinor) {
      throw new AccountingValidationError('Line discount must be between 0 and gross total', 'INVALID_DISCOUNT');
    }

    appliedDiscountBps = grossMinor > 0n ? Number((input.explicitDiscountMinor * 10_000n + grossMinor / 2n) / grossMinor) : 0;
    discountSource = input.explicitDiscountMinor > 0n ? 'line_override' : 'none';
  } else if (input.explicitLineDiscountBps !== undefined) {
    appliedDiscountBps = input.explicitLineDiscountBps;
    discountSource = appliedDiscountBps > 0 ? 'line_override' : 'none';
  } else if (input.customerDiscountBps > 0) {
    appliedDiscountBps = input.customerDiscountBps;
    discountSource = 'customer_override';
  } else if (input.itemDiscountBps > 0) {
    appliedDiscountBps = input.itemDiscountBps;
    discountSource = 'item_default';
  }

  const discountMinor = input.explicitDiscountMinor !== undefined ? input.explicitDiscountMinor : mulBps(grossMinor, appliedDiscountBps);
  const afterDiscount = grossMinor - discountMinor;

  let taxableMinor: MinorUnits;
  let taxMinor: MinorUnits;
  let netTotalMinor: MinorUnits;

  if (input.taxInclusive && input.taxRateBps > 0) {
    const denom = BigInt(10_000 + input.taxRateBps);

    taxableMinor = (afterDiscount * 10_000n + denom / 2n) / denom;
    taxMinor = afterDiscount - taxableMinor;
    netTotalMinor = afterDiscount;
  } else {
    taxableMinor = afterDiscount;
    taxMinor = mulBps(taxableMinor, input.taxRateBps);
    netTotalMinor = taxableMinor + taxMinor;
  }

  const commBasisAmount =
    (input.commissionTaxBasis ?? 'ex_tax') === 'inc_tax' ? netTotalMinor : taxableMinor;
  const commissionMinor =
    input.commissionRateBps && input.commissionRateBps > 0
      ? mulBps(commBasisAmount, input.commissionRateBps)
      : 0n;

  return {
    grossMinor,
    appliedDiscountBps,
    discountSource,
    discountMinor,
    taxableMinor,
    taxMinor,
    netTotalMinor,
    commissionMinor,
  };
}

export function defaultSalesDiscountBps(customerBps: number, itemBps: number, overrideDiscounts = false): number {
  if (overrideDiscounts) {
    return 0;
  }

  return customerBps > 0 ? customerBps : itemBps;
}

function compareRemainders(a: { idx: number; rem: bigint }, b: { idx: number; rem: bigint }): number {
  if (a.rem === b.rem) {
    return a.idx - b.idx;
  }

  return b.rem > a.rem ? 1 : -1;
}

export function splitPosDiscount(totalMinor: MinorUnits, grosses: MinorUnits[]): MinorUnits[] {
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
