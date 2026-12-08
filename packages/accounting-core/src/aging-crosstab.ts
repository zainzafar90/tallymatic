import { AccountingValidationError } from './errors.js';

export interface AgingItem {
  dueDate: string;
  balanceMinor: bigint;
}

export interface AgingBuckets {
  currentMinor: bigint;
  d1To30Minor: bigint;
  d31To60Minor: bigint;
  d61To90Minor: bigint;
  d90PlusMinor: bigint;
  totalMinor: bigint;
}

export interface MonthlyMetricPoint {
  date: string;
  groupKey: string;
  groupLabel: string;
  measureOneMinor: bigint;
  measureTwoMinor: bigint;
}

export interface MonthlyCrosstabRow {
  groupKey: string;
  groupLabel: string;
  monthsOneMinor: bigint[];
  monthsTwoMinor: bigint[];
  annualOneMinor: bigint;
  annualTwoMinor: bigint;
}

export interface DocumentLinePricingResult {
  grossMinor: bigint;
  appliedDiscountBps: number;
  discountSource: 'customer' | 'item' | 'none';
  discountMinor: bigint;
  taxableMinor: bigint;
  taxMinor: bigint;
  lineTotalMinor: bigint;
}

function isoDateToUtcDay(iso: string): number {
  const parts = iso.slice(0, 10).split('-').map(Number);
  const y = parts[0] ?? 0;
  const m = parts[1] ?? 0;
  const d = parts[2] ?? 0;
  const dt = new Date(Date.UTC(y, m - 1, d));

  if (!y || !m || !d || dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
    throw new AccountingValidationError(`Invalid ISO date: ${iso}`, 'INVALID_DATE');
  }

  return Math.floor(dt.getTime() / 86_400_000);
}

export function computeAgingBuckets(items: AgingItem[], asOfDate: string): AgingBuckets {
  const asOfDay = isoDateToUtcDay(asOfDate);
  let currentMinor = 0n;
  let d1To30Minor = 0n;
  let d31To60Minor = 0n;
  let d61To90Minor = 0n;
  let d90PlusMinor = 0n;

  for (const item of items) {
    if (item.balanceMinor <= 0n) {
      continue;
    }

    const daysPastDue = asOfDay - isoDateToUtcDay(item.dueDate);

    if (daysPastDue <= 0) {
      currentMinor += item.balanceMinor;
    } else if (daysPastDue <= 30) {
      d1To30Minor += item.balanceMinor;
    } else if (daysPastDue <= 60) {
      d31To60Minor += item.balanceMinor;
    } else if (daysPastDue <= 90) {
      d61To90Minor += item.balanceMinor;
    } else {
      d90PlusMinor += item.balanceMinor;
    }
  }

  return {
    currentMinor,
    d1To30Minor,
    d31To60Minor,
    d61To90Minor,
    d90PlusMinor,
    totalMinor: currentMinor + d1To30Minor + d31To60Minor + d61To90Minor + d90PlusMinor,
  };
}

export function buildMonthlyCrosstab(points: MonthlyMetricPoint[], year: number): MonthlyCrosstabRow[] {
  const rows = new Map<string, MonthlyCrosstabRow>();
  const prefix = `${year}-`;

  for (const pt of points) {
    if (!pt.date.startsWith(prefix)) {
      continue;
    }

    const monthIdx = Number(pt.date.slice(5, 7)) - 1;

    if (monthIdx < 0 || monthIdx > 11) {
      continue;
    }

    let row = rows.get(pt.groupKey);

    if (!row) {
      row = {
        groupKey: pt.groupKey,
        groupLabel: pt.groupLabel,
        monthsOneMinor: Array.from({ length: 12 }, () => 0n),
        monthsTwoMinor: Array.from({ length: 12 }, () => 0n),
        annualOneMinor: 0n,
        annualTwoMinor: 0n,
      };
      rows.set(pt.groupKey, row);
    }

    row.monthsOneMinor[monthIdx] = (row.monthsOneMinor[monthIdx] ?? 0n) + pt.measureOneMinor;
    row.monthsTwoMinor[monthIdx] = (row.monthsTwoMinor[monthIdx] ?? 0n) + pt.measureTwoMinor;
    row.annualOneMinor += pt.measureOneMinor;
    row.annualTwoMinor += pt.measureTwoMinor;
  }

  return [...rows.values()].sort((a, b) => {
    if (b.annualOneMinor > a.annualOneMinor) {
      return 1;
    }

    if (b.annualOneMinor < a.annualOneMinor) {
      return -1;
    }

    return a.groupKey.localeCompare(b.groupKey);
  });
}

function roundHalfUpDiv(numerator: bigint, denominator: bigint): bigint {
  return (numerator + denominator / 2n) / denominator;
}

/* Customer discount overrides item discount; tax after discount */
export function computeDocumentLinePricing(params: {
  qty: number;
  unitPriceMinor: bigint;
  itemDiscountBps: number;
  customerDiscountBps: number;
  taxBps: number;
}): DocumentLinePricingResult {
  if (!Number.isFinite(params.qty) || params.qty <= 0) {
    throw new AccountingValidationError('Quantity must be strictly positive', 'INVALID_QTY');
  }

  if (params.unitPriceMinor <= 0n) {
    throw new AccountingValidationError('Unit price must be strictly positive', 'INVALID_UNIT_PRICE');
  }

  if (
    params.itemDiscountBps < 0 ||
    params.itemDiscountBps > 10_000 ||
    params.customerDiscountBps < 0 ||
    params.customerDiscountBps > 10_000 ||
    params.taxBps < 0 ||
    params.taxBps > 10_000
  ) {
    throw new AccountingValidationError('Discount and tax rates must be within 0..10000 bps', 'INVALID_RATE_BPS');
  }

  const qtyScaled = BigInt(Math.round(params.qty * 10_000));
  const grossMinor = roundHalfUpDiv(qtyScaled * params.unitPriceMinor, 10_000n);
  let appliedDiscountBps = 0;
  let discountSource: 'customer' | 'item' | 'none' = 'none';

  if (params.customerDiscountBps > 0) {
    appliedDiscountBps = params.customerDiscountBps;
    discountSource = 'customer';
  } else if (params.itemDiscountBps > 0) {
    appliedDiscountBps = params.itemDiscountBps;
    discountSource = 'item';
  }

  const discountMinor = roundHalfUpDiv(grossMinor * BigInt(appliedDiscountBps), 10_000n);
  const taxableMinor = grossMinor - discountMinor;
  const taxMinor = roundHalfUpDiv(taxableMinor * BigInt(params.taxBps), 10_000n);

  return {
    grossMinor,
    appliedDiscountBps,
    discountSource,
    discountMinor,
    taxableMinor,
    taxMinor,
    lineTotalMinor: taxableMinor + taxMinor,
  };
}
