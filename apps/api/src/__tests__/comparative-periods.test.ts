import { expect, it } from 'vitest';
import { comparativePeriods } from '../modules/reports/finance-profit.js';

it.each([
  ['2026-04-01', '2026-06-30', '2026-01-01', '2026-03-31'],
  ['2024-03-01', '2024-03-31', '2024-02-01', '2024-02-29'],
  ['2024-01-01', '2024-12-31', '2023-01-01', '2023-12-31'],
  ['2026-01-01', '2026-12-12', '2025-01-01', '2025-12-12'],
  ['2024-01-01', '2024-02-29', '2023-11-01', '2023-12-31'],
  ['2026-12-02', '2026-12-04', '2026-11-29', '2026-12-01'],
])('compares complete calendar periods and custom ranges for %s through %s', (fromDate, toDate, compareFromDate, compareToDate) => {
  const range = comparativePeriods({
    organizationId: '', engineId: 'financial_statements', dataset: 'sales', basis: 'accrual', fromDate, toDate,
  });

  expect(range).toEqual({ fromDate, toDate, compareFromDate, compareToDate });
});
