import type { JournalEntryRecord } from '@tezaccount/accounting-core';
import { minorToNumber } from '@tezaccount/shared';

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export interface DashboardPnlSeriesPoint {
  month: string;
  label: string;
  revenue: number;
  costOfSales: number;
  operatingExpenses: number;
  expenses: number;
  netProfit: number;
}

export interface DashboardSalesReturnsPoint {
  month: string;
  label: string;
  grossSales: number;
  returns: number;
  netSales: number;
  invoiceCount: number;
  returnCount: number;
}

export interface DashboardExpenseBreakdownItem {
  accountCode: string;
  accountName: string;
  isCogs: boolean;
  amount: number;
}

export function buildRecentMonthKeys(todayIso: string, monthsCount: number): string[] {
  const count = Math.min(Math.max(monthsCount, 3), 24);
  const year = Number(todayIso.slice(0, 4));
  const month = Number(todayIso.slice(5, 7));
  const keys: string[] = [];

  for (let i = count - 1; i >= 0; i -= 1) {
    const dt = new Date(Date.UTC(year, month - 1 - i, 1));

    keys.push(`${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`);
  }

  return keys;
}

export function monthShortLabel(yearMonth: string): string {
  const mIdx = Number(yearMonth.slice(5, 7)) - 1;

  return MONTH_SHORT[mIdx] ?? yearMonth;
}

export function buildMonthlyPnlSeries(params: {
  todayIso: string;
  monthsCount: number;
  entries: JournalEntryRecord[];
  incomeCodes: Set<string>;
  cogsCodes: Set<string>;
  opexCodes: Set<string>;
  hideCost: boolean;
}): DashboardPnlSeriesPoint[] {
  const keys = buildRecentMonthKeys(params.todayIso, params.monthsCount);
  const map = new Map<string, { rev: bigint; cogs: bigint; opex: bigint }>(
    keys.map((k) => [k, { rev: 0n, cogs: 0n, opex: 0n }])
  );

  for (const entry of params.entries) {
    if (entry.status !== 'posted' && entry.status !== 'reversed') {
      continue;
    }

    const bucket = map.get(entry.entryDate.slice(0, 7));

    if (!bucket) {
      continue;
    }

    for (const line of entry.lines) {
      if (params.incomeCodes.has(line.accountCode)) {
        bucket.rev += line.creditBaseMinor - line.debitBaseMinor;
      } else if (!params.hideCost && params.cogsCodes.has(line.accountCode)) {
        bucket.cogs += line.debitBaseMinor - line.creditBaseMinor;
      } else if (!params.hideCost && params.opexCodes.has(line.accountCode)) {
        bucket.opex += line.debitBaseMinor - line.creditBaseMinor;
      }
    }
  }

  return keys.map((ym) => {
    const b = map.get(ym) ?? { rev: 0n, cogs: 0n, opex: 0n };
    const expensesMinor = params.hideCost ? 0n : b.cogs + b.opex;

    return {
      month: ym,
      label: monthShortLabel(ym),
      revenue: minorToNumber(b.rev),
      costOfSales: params.hideCost ? 0 : minorToNumber(b.cogs),
      operatingExpenses: params.hideCost ? 0 : minorToNumber(b.opex),
      expenses: minorToNumber(expensesMinor),
      netProfit: params.hideCost ? 0 : minorToNumber(b.rev - expensesMinor),
    };
  });
}
