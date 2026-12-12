import type { TrialBalanceReport } from '@tezaccount/accounting-core';
import { minorToNumber } from '@tezaccount/shared';
import { deriveProfitAndLossFromTb } from '../ledger/ledger-sql-aggregate.helper.js';
import { reportTable, sumMinor } from './report-table.js';
import type { ReportRunRequest } from './report-types.js';

const nominalColumns = [{ key: 'code', label: 'Code' }, { key: 'account', label: 'Nominal' }];
const movementColumns = [
  { key: 'debit', label: 'Period Debit', type: 'number' }, { key: 'credit', label: 'Period Credit', type: 'number' },
] as const;

function balances(period: TrialBalanceReport, prior?: TrialBalanceReport) {
  const byCode = new Map(prior?.rows.map(r => [r.accountCode, r]));
  const current = new Map(period.rows.map(r => [r.accountCode, r]));
  const nominals = new Map([...byCode, ...current]);

  return [...nominals.values()].sort((a, b) => a.accountCode.localeCompare(b.accountCode)).map(row => {
    const code = row.accountCode;
    const old = byCode.get(code);
    const opening = (old?.netDebitMinor ?? 0n) - (old?.netCreditMinor ?? 0n);
    const debit = current.get(code)?.grossDebitMinor ?? 0n;
    const credit = current.get(code)?.grossCreditMinor ?? 0n;

    return { code, account: row.accountName, category: row.category, opening, debit, credit, closing: opening + debit - credit };
  });
}

export function sixColumnTrialBalance(req: ReportRunRequest, period: TrialBalanceReport, prior: TrialBalanceReport | undefined, digits: number) {
  const lines = balances(period, prior);
  const debit = (v: bigint) => v > 0n ? v : 0n;
  const credit = (v: bigint) => v < 0n ? -v : 0n;
  const amount = (v: bigint) => minorToNumber(v, digits);
  const totals = {
    openingDebit: amount(prior?.totalClosingDebitMinor ?? 0n), openingCredit: amount(prior?.totalClosingCreditMinor ?? 0n),
    debit: amount(period.totalGrossDebitMinor), credit: amount(period.totalGrossCreditMinor),
    closingDebit: sumMinor(lines, r => debit(r.closing), digits), closingCredit: sumMinor(lines, r => credit(r.closing), digits),
    balanced: period.isBalanced && prior?.isBalanced !== false ? 'Balanced' : 'Unbalanced',
  };

  return reportTable(req, [
    ...nominalColumns,
    { key: 'openingDebit', label: 'Opening Debit', type: 'number' }, { key: 'openingCredit', label: 'Opening Credit', type: 'number' },
    ...movementColumns,
    { key: 'closingDebit', label: 'Closing Debit', type: 'number' }, { key: 'closingCredit', label: 'Closing Credit', type: 'number' },
  ], lines.map(r => ({
    code: r.code, account: r.account, openingDebit: amount(debit(r.opening)), openingCredit: amount(credit(r.opening)),
    debit: amount(r.debit), credit: amount(r.credit), closingDebit: amount(debit(r.closing)), closingCredit: amount(credit(r.closing)),
  })), totals);
}

export function periodicTrialBalance(req: ReportRunRequest, period: TrialBalanceReport, digits: number) {
  const amount = (v: bigint) => minorToNumber(v, digits);
  const totals = {
    debit: amount(period.totalGrossDebitMinor), credit: amount(period.totalGrossCreditMinor),
    netDebit: amount(period.totalClosingDebitMinor), netCredit: amount(period.totalClosingCreditMinor),
    balanced: period.isBalanced ? 'Balanced' : 'Unbalanced',
  };

  return reportTable(req, [
    ...nominalColumns, ...movementColumns,
    { key: 'netDebit', label: 'Net Debit', type: 'number' }, { key: 'netCredit', label: 'Net Credit', type: 'number' },
  ], period.rows.map(r => ({
    code: r.accountCode, account: r.accountName, debit: amount(r.grossDebitMinor), credit: amount(r.grossCreditMinor),
    netDebit: amount(r.netDebitMinor), netCredit: amount(r.netCreditMinor),
  })), totals);
}

export function periodicBalanceSheet(req: ReportRunRequest, period: TrialBalanceReport, prior: TrialBalanceReport | undefined, digits: number) {
  const lines = balances(period, prior).filter(r => ['asset', 'liability', 'equity'].includes(r.category));
  const openingProfit = prior ? deriveProfitAndLossFromTb(prior).netProfitMinor : 0n;
  const movementProfit = deriveProfitAndLossFromTb(period).netProfitMinor;
  const assets = lines.filter(r => r.category === 'asset').reduce((sum, r) => sum + r.closing, 0n);
  const other = lines.filter(r => r.category !== 'asset').reduce((sum, r) => sum - r.closing, openingProfit + movementProfit);
  const amount = (v: bigint) => minorToNumber(v, digits);
  const rows = lines.map(r => {
    const sign = r.category === 'asset' ? 1n : -1n;

    return {
      group: r.category.toUpperCase(), code: r.code, account: r.account, opening: amount(sign * r.opening),
      movement: amount(sign * (r.debit - r.credit)), closing: amount(sign * r.closing),
    };
  });

  if (period.rows.length || prior?.rows.length) {
    rows.push({
      group: 'EQUITY', code: 'CY-PNL', account: 'Current Period Net Profit / (Loss)',
      opening: amount(openingProfit), movement: amount(movementProfit), closing: amount(openingProfit + movementProfit),
    });
  }

  return reportTable(req, [
    { key: 'group', label: 'Group' }, ...nominalColumns, { key: 'opening', label: 'Opening Balance', type: 'number' },
    { key: 'movement', label: 'Net Movement', type: 'number' }, { key: 'closing', label: 'Closing Balance', type: 'number' },
  ], rows, { assets: amount(assets), liabilitiesAndEquity: amount(other), balanced: assets === other ? 'Yes' : 'No' });
}

export async function openingWindow(
  req: ReportRunRequest, variant: string, digits: number, trial: (from?: string, to?: string) => Promise<TrialBalanceReport>
) {
  const initial = new Map<string, bigint>();
  const enabled = req.fromDate && (variant === 'balance_sheet' || variant === 'trial_balance');

  if (enabled && req.fromDate) {
    const before = new Date(Date.parse(req.fromDate) - 86400000).toISOString().slice(0, 10);
    const prior = await trial(undefined, before);

    for (const row of prior.rows) {
      const sign = variant === 'balance_sheet' && row.category !== 'asset' ? -1n : 1n;

      initial.set(row.accountCode, sign * (row.netDebitMinor - row.netCreditMinor));
    }

    if (variant === 'balance_sheet') {
      initial.set('CY-PNL', deriveProfitAndLossFromTb(prior, req.businessUnitId).netProfitMinor);
    }
  }

  function values(code: string, closing: bigint) {
    const result: Record<string, number> = {};

    if (enabled) {
      const opening = initial.get(code) ?? 0n;

      result.opening = minorToNumber(opening, digits);
      result.movement = minorToNumber(closing - opening, digits);
    }

    return result;
  }

  const columns = enabled ? [
    { key: 'opening', label: 'Opening Balance', type: 'number' }, { key: 'movement', label: 'Net Movement', type: 'number' },
  ] as const : [];

  return { columns, values };
}
