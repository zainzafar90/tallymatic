import { buildMonthlyCrosstab } from '@tezaccount/accounting-core';
import { CURRENCY_BY_CODE, minorToNumber, REPORT_CATALOGS, type AnalyticalMeasure, type AnalyticalPreset } from '@tezaccount/shared';
import { groupRows, reportTable, sumMinor } from './report-table.js';
import type { ReportExecutionResult, ReportRunRequest } from './report-types.js';

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'] as const;
const QUANTITY = new Set(['quantity', 'ordered', 'fulfilled', 'billed']);

export interface AnalyticalPoint {
  date: string;
  groupKey: string;
  groupLabel: string;
  currency?: string;
  category?: string;
  values: Partial<Record<AnalyticalMeasure, bigint | null>>;
}

function unitRate(amount: bigint, qty: bigint, digits: number) {
  if (qty === 0n) {
    return null;
  }

  const numerator = (amount < 0n ? -amount : amount) * 10_000n;
  const denominator = qty < 0n ? -qty : qty;
  const rate = (numerator + denominator / 2n) / denominator;

  return minorToNumber((qty < 0n) === (amount < 0n) ? rate : -rate, digits);
}

function monthly(points: AnalyticalPoint[], year: number, measure: AnalyticalMeasure, digits: number) {
  const missing = new Set<string>();
  const metrics = points.map(({ date, groupKey, groupLabel, values }) => {
    const qty = values.ordered ?? values.quantity;
    const value = measure === 'rate' ? (values.amount ?? 0n) - (values.tax ?? 0n) : values[measure];

    if (value === null || (measure === 'rate' && qty === null)) {
      missing.add(groupKey);
      missing.add(groupKey + ':' + Number(date.slice(5, 7)));
    }

    return { date, groupKey, groupLabel, measureOneMinor: value ?? 0n, measureTwoMinor: qty ?? 0n };
  });

  return buildMonthlyCrosstab(metrics, year).map(r => {
    function display(amount: bigint, qty: bigint, key: string) {
      if (missing.has(key)) {
        return null;
      }

      return measure === 'rate' ? unitRate(amount, qty, digits) : minorToNumber(amount, QUANTITY.has(measure) ? 4 : digits);
    }

    const columns: ReportExecutionResult['rows'][number] = { party: r.groupLabel, year, measure: REPORT_CATALOGS.en.measures[measure] };

    MONTHS.forEach((month, i) => {
      columns[month] = display(r.monthsOneMinor[i] ?? 0n, r.monthsTwoMinor[i] ?? 0n, r.groupKey + ':' + (i + 1));
    });
    columns.annual = display(r.annualOneMinor, r.annualTwoMinor, r.groupKey);

    return { key: r.groupKey, columns };
  });
}

export function analyticalCrosstab(req: ReportRunRequest, pivot: AnalyticalPreset, points: AnalyticalPoint[], baseDigits = 2) {
  const first = req.measureOne ?? pivot.measures[0];
  const second = req.measureTwo ?? (first === pivot.measures[1] ? pivot.measures[0] : pivot.measures[1]);
  const paired = Boolean(req.measureTwo) || pivot.paired;
  const profit = pivot.source === 'profit' || pivot.source === 'projectProfit';
  const orders = pivot.source === 'salesOrders' || pivot.source === 'purchaseOrders';
  const rows: ReportExecutionResult['rows'] = [];
  const groups = groupRows(points, p => p.date.slice(0, 4) + (p.currency ?? ''));

  for (const group of groups) {
    const { date, currency } = group[0];
    const year = Number(date.slice(0, 4));
    const digits = CURRENCY_BY_CODE.get(currency ?? '')?.minorDigits ?? baseDigits;
    const secondary = new Map(monthly(group, year, second, digits).map(r => [r.key, r.columns]));
    const categories = new Map(group.map(p => [p.groupKey, p.category]));

    for (const { key, columns } of monthly(group, year, first, digits)) {
      const other = secondary.get(key);
      const dimensions = { ...currency ? { currency } : {}, ...profit ? { category: categories.get(key) ?? '' } : {} };

      if (paired && other) {
        rows.push({ ...dimensions, ...columns }, { ...dimensions, ...other });
      } else {
        rows.push({ ...dimensions, ...columns, measureTwo: other?.annual ?? null });
      }
    }
  }

  const totals = { rows: rows.length } as ReportExecutionResult['totals'];

  if (profit) {
    totals.netProfit = sumMinor(points, p => p.values.net ?? 0n, baseDigits);
  }

  const report = reportTable({ ...req, presetName: pivot.variant }, [
    { key: 'party', label: 'Dimension' }, { key: 'year', label: 'Year' },
    ...orders ? [{ key: 'currency', label: 'Currency' }] : [],
    ...profit ? [{ key: 'category', label: 'Category' }] : [],
    { key: 'measure', label: 'Measure' },
    ...MONTHS.map(key => ({ key, label: key.toUpperCase(), type: 'number' as const })),
    { key: 'annual', label: 'Annual Total', type: 'number' },
    ...paired ? [] : [{ key: 'measureTwo', label: REPORT_CATALOGS.en.measures[second], type: 'number' as const }],
  ], rows, totals);
  const years = [...new Set(points.map(p => p.date.slice(0, 4)))].sort();
  const bounds = [req.fromDate ?? years[0], req.toDate ?? years.at(-1)].filter(Boolean);
  const range = [...new Set(bounds)].join(' – ');
  const period = req.year ? String(req.year) : range || '—';

  const legacy = ['sales_pivot', 'bills_pivot', 'bank_pivot', 'nominal_pivot'].includes(pivot.variant);
  const title = legacy ? 'Analytical 12-Month Pivot (' + period + ' · ' + pivot.source + ')' : pivot.label + ' (' + period + ')';

  return {
    ...report, title,
    titleParams: { year: period, dataset: pivot.source },
  };
}
