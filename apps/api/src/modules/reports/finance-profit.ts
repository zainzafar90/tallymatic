import type { ProfitAndLossReport, TrialBalanceReport } from '@tezaccount/accounting-core';
import { minorToNumber } from '@tezaccount/shared';
import { todayIsoDate } from '../../infra/tenant-context.js';
import { deriveProfitAndLossFromTb } from '../ledger/ledger-sql-aggregate.helper.js';
import { groupRows, reportTable, sumMinor } from './report-table.js';
import type { ReportRunRequest } from './report-types.js';

const nominalColumns = [{ key: 'code', label: 'Code' }, { key: 'account', label: 'Nominal' }];

export function profitStatement(
  req: ReportRunRequest, variant: string, period: TrialBalanceReport, pnl: ProfitAndLossReport,
  catalog: Map<string, { sectionId: string; section: string }>, digits: number
) {
  const amount = (v: bigint) => minorToNumber(v, digits);
  const totals = {
    revenue: amount(pnl.revenueMinor), expenses: amount(pnl.operatingExpensesMinor + pnl.costOfSalesMinor),
    netProfit: amount(pnl.netProfitMinor),
  };

  if (variant === 'income_statement') {
    const statement = {
      revenue: totals.revenue, costOfSales: amount(pnl.costOfSalesMinor), grossProfit: amount(pnl.grossProfitMinor),
      operatingExpenses: amount(pnl.operatingExpensesMinor), netProfit: totals.netProfit,
    };

    return reportTable(req, [
      { key: 'revenue', label: 'Revenue', type: 'number' }, { key: 'costOfSales', label: 'Cost of Sales', type: 'number' },
      { key: 'grossProfit', label: 'Gross Profit', type: 'number' }, { key: 'operatingExpenses', label: 'Operating Expenses', type: 'number' },
      { key: 'netProfit', label: 'Net Profit', type: 'number' },
    ], pnl.lines.length ? [statement] : [], totals);
  }

  const columns = [{ key: 'category', label: 'Category' }, { key: 'section', label: 'Section' }];
  const amountColumn = { key: 'amount', label: 'Amount', type: 'number' } as const;

  if (variant === 'profit_and_loss_summary') {
    const sections = groupRows(pnl.lines, r => catalog.get(r.accountCode)?.sectionId ?? r.accountCode);

    return reportTable(req, [...columns, amountColumn], sections.map(group => ({
      category: group[0].category, section: catalog.get(group[0].accountCode)?.section ?? '',
      amount: sumMinor(group, r => r.amountMinor, digits),
    })), totals);
  }

  const expenses = variant === 'expense_nominal_summary';
  const lines = period.rows.filter(r => r.category === 'expense' || (!expenses && r.category === 'income'));

  return reportTable(req, [
    ...columns, ...nominalColumns, { key: 'debit', label: 'Debit', type: 'number' },
    { key: 'credit', label: 'Credit', type: 'number' }, amountColumn,
  ], lines.map(r => ({
    category: r.category, section: catalog.get(r.accountCode)?.section ?? '', code: r.accountCode, account: r.accountName,
    debit: amount(r.grossDebitMinor), credit: amount(r.grossCreditMinor),
    amount: amount(r.category === 'expense' ? r.netDebitMinor - r.netCreditMinor : r.netCreditMinor - r.netDebitMinor),
  })), expenses ? {
    debit: sumMinor(lines, r => r.grossDebitMinor, digits), credit: sumMinor(lines, r => r.grossCreditMinor, digits), expenses: totals.expenses,
  } : totals);
}

export function comparativePeriods(req: ReportRunRequest) {
  const today = todayIsoDate();
  const toDate = req.toDate ?? (req.fromDate && req.fromDate > today ? req.fromDate : today);
  const fromDate = req.fromDate ?? toDate.slice(0, 4) + '-01-01';

  if (req.compareFromDate && req.compareToDate) {
    return { fromDate, toDate, compareFromDate: req.compareFromDate, compareToDate: req.compareToDate };
  }

  const start = new Date(fromDate);
  const end = new Date(toDate);
  const iso = (date: Date) => date.toISOString().slice(0, 10);
  const previousEnd = new Date(start.getTime() - 86400000);
  const previous = new Date(previousEnd.getTime() - (end.getTime() - start.getTime()));
  const monthEnd = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0));

  if (start.getUTCDate() === 1 && toDate === iso(monthEnd)) {
    const months = 12 * (end.getUTCFullYear() - start.getUTCFullYear()) + end.getUTCMonth() - start.getUTCMonth() + 1;

    previous.setTime(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() - months, 1));
  } else if (fromDate.endsWith('-01-01') && start.getUTCFullYear() === end.getUTCFullYear() && fromDate !== toDate) {
    previous.setTime(Date.UTC(start.getUTCFullYear() - 1, 0, 1));
    previousEnd.setTime(Date.UTC(end.getUTCFullYear() - 1, end.getUTCMonth(), end.getUTCDate()));
  }

  return { fromDate, toDate, compareFromDate: iso(previous), compareToDate: iso(previousEnd) };
}

export const comparisonColumns = [
  { key: 'currentDates', label: 'Current Dates' }, { key: 'comparisonDates', label: 'Comparison Dates' },
];

export function comparisonDates(periods: ReturnType<typeof comparativePeriods>) {
  return {
    currentDates: periods.fromDate + ' – ' + periods.toDate,
    comparisonDates: periods.compareFromDate + ' – ' + periods.compareToDate,
  };
}

export function comparativeProfit(
  req: ReportRunRequest, current: TrialBalanceReport, comparison: TrialBalanceReport, periods: ReturnType<typeof comparativePeriods>, digits: number
) {
  const dates = comparisonDates(periods);
  const first = deriveProfitAndLossFromTb(current);
  const second = deriveProfitAndLossFromTb(comparison);
  const primary = new Map(first.lines.map(r => [r.accountCode, r]));
  const other = new Map(second.lines.map(r => [r.accountCode, r]));
  const nominals = new Map([...other, ...primary]);
  const amount = (v: bigint) => minorToNumber(v, digits);
  const rows = [...nominals.values()].sort((a, b) => a.accountCode.localeCompare(b.accountCode)).map(r => {
    const currentMinor = primary.get(r.accountCode)?.amountMinor ?? 0n;
    const comparisonMinor = other.get(r.accountCode)?.amountMinor ?? 0n;

    return {
      category: r.category, code: r.accountCode, account: r.accountName,
      ...dates, current: amount(currentMinor), comparison: amount(comparisonMinor), change: amount(currentMinor - comparisonMinor),
    };
  });

  return reportTable(req, [
    { key: 'category', label: 'Category' }, ...nominalColumns, { key: 'current', label: 'Current Period', type: 'number' },
    { key: 'comparison', label: 'Comparison Period', type: 'number' }, { key: 'change', label: 'Change', type: 'number' }, ...comparisonColumns,
  ], rows, {
    fromDate: periods.fromDate, toDate: periods.toDate, compareFromDate: periods.compareFromDate, compareToDate: periods.compareToDate,
    netProfit: amount(first.netProfitMinor), comparisonProfit: amount(second.netProfitMinor),
    profitChange: amount(first.netProfitMinor - second.netProfitMinor),
  });
}
