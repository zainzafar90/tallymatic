import { matchesSelection } from './report-selection.js';
import { and, asc, eq } from 'drizzle-orm';
import type { TrialBalanceReport } from '@tezaccount/accounting-core';
import { accounts, accountSections, type TezAccountTx } from '@tezaccount/db';
import { minorToNumber, resolveReportVariant } from '@tezaccount/shared';
import { DomainError } from '../../infra/errors.js';
import { assertOrgBranchTx } from '../../infra/request-branch.js';
import { resolveOrgBaseCurrencyTx } from '../fx/fx-context.helper.js';
import { ledgerActivityLines } from './ledger-activity.query.js';
import { buildTrialBalanceFromTotals, deriveProfitAndLossFromTb, queryAccrualTrialBalanceSqlTx } from '../ledger/ledger-sql-aggregate.helper.js';
import { buildLedgerActivityReport } from './engines-ledger-activity.helper.js';
import { openingWindow, periodicBalanceSheet, periodicTrialBalance, sixColumnTrialBalance } from './finance-balances.js';
import { comparativePeriods, comparativeProfit, profitStatement } from './finance-profit.js';
import { reportTable } from './report-table.js';
import type { ReportExecutionResult, ReportRunRequest } from './report-types.js';

export async function runFinancialStatementsEngine(
  tx: TezAccountTx,
  req: ReportRunRequest,
  canViewBanks = true,
  staleMonthsOut?: Set<string>
): Promise<ReportExecutionResult> {
  if (req.branchId) {
    await assertOrgBranchTx(tx, req.organizationId, req.branchId, { activeOnly: false });
  }

  const preset = req.presetName ?? 'Trial Balance';
  const variant = resolveReportVariant(req.engineId, preset);

  if (req.engineId === 'ledger_activity') {
    return buildLedgerActivityReport(tx, req, variant, canViewBanks);
  }

  const selection = variant === 'nominal_directory' ? and(
    matchesSelection(accounts.sectionId, req.sectionId, req.sectionIds), matchesSelection(accounts.id, req.nominalId, req.nominalIds)
  ) : undefined;
  const acctRows = await tx
    .select({
      id: accounts.id, code: accounts.code, name: accounts.name, category: accounts.category, isBankOrCash: accounts.isBankOrCash,
      sectionId: accounts.sectionId, section: accountSections.name, status: accounts.status, currency: accounts.currencyCode,
    })
    .from(accounts)
    .innerJoin(accountSections, and(eq(accountSections.id, accounts.sectionId), eq(accountSections.organizationId, req.organizationId)))
    .where(and(eq(accounts.organizationId, req.organizationId), selection))
    .orderBy(asc(accounts.code));

  if (req.branchId && ['balance_sheet', 'periodic_balance_sheet'].includes(variant)) {
    throw new DomainError('Balance sheet cannot be filtered by branch', 400, 'BRANCH_FILTER_UNSUPPORTED');
  }

  if (variant === 'nominal_directory') {
    const rows = acctRows.filter(a => (canViewBanks || !a.isBankOrCash) && (!req.status || a.status === req.status))
      .map(a => ({ section: a.section, code: a.code, account: a.name, currency: a.currency, status: a.status }));

    return reportTable(req, [
      { key: 'section', label: 'Section' }, { key: 'code', label: 'Code' }, { key: 'account', label: 'Nominal' },
      { key: 'currency', label: 'Currency' }, { key: 'status', label: 'Status' },
    ], rows, { count: rows.length });
  }

  let trialBalance: (fromDate?: string, toDate?: string) => Promise<TrialBalanceReport>;

  if (req.basis === 'accrual') {
    trialBalance = (fromDate, toDate) => queryAccrualTrialBalanceSqlTx(tx, {
      organizationId: req.organizationId, acctRows, fromDate, toDate, businessUnitId: req.businessUnitId,
      branchId: req.branchId, projectId: req.projectId, excludeBankAccounts: !canViewBanks, staleMonthsOut,
    });
  } else {
    trialBalance = async (fromDate, toDate) => {
      const rows = await ledgerActivityLines(tx, { ...req, fromDate, toDate }, canViewBanks);
      const totals = new Map<string, { dr: bigint; cr: bigint }>();

      for (const row of rows) {
        const current = totals.get(row.accountId) ?? { dr: 0n, cr: 0n };

        current.dr += row.debitBaseMinor;
        current.cr += row.creditBaseMinor;
        totals.set(row.accountId, current);
      }

      return { ...buildTrialBalanceFromTotals(acctRows, totals, !canViewBanks), basis: 'cash' };
    };
  }

  const { baseDigits } = await resolveOrgBaseCurrencyTx(tx, req.organizationId);
  const amount = (minor: bigint) => minorToNumber(minor, baseDigits);

  if (variant === 'profit_and_loss_comparative') {
    const periods = comparativePeriods(req);
    const current = await trialBalance(periods.fromDate, periods.toDate);
    const comparison = await trialBalance(periods.compareFromDate, periods.compareToDate);

    return comparativeProfit(req, current, comparison, periods, baseDigits);
  }

  const tb = await trialBalance(['balance_sheet', 'trial_balance'].includes(variant) ? undefined : req.fromDate, req.toDate);

  if (variant === 'periodic_trial_balance') {
    return periodicTrialBalance(req, tb, baseDigits);
  }

  if (variant === 'trial_balance_six_columns' || variant === 'periodic_balance_sheet') {
    const cutoff = req.fromDate && new Date(Date.parse(req.fromDate) - 86400000).toISOString().slice(0, 10);
    const opening = cutoff ? await trialBalance(undefined, cutoff) : undefined;

    return variant === 'periodic_balance_sheet'
      ? periodicBalanceSheet(req, tb, opening, baseDigits)
      : sixColumnTrialBalance(req, tb, opening, baseDigits);
  }

  const pnl = deriveProfitAndLossFromTb(tb, req.businessUnitId);
  const window = await openingWindow(req, variant, baseDigits, trialBalance);

  if (['profit_and_loss_summary', 'profit_and_loss_detailed', 'expense_nominal_summary', 'income_statement'].includes(variant)) {
    return profitStatement(req, variant, tb, pnl, new Map(acctRows.map(a => [a.code, a])), baseDigits);
  }

  if (variant === 'profit_and_loss') {
    const rows = pnl.lines.map((r) => ({
      section: r.category === 'income' ? 'Income' : 'Expense',
      code: r.accountCode,
      account: r.accountName,
      amount: amount(r.amountMinor),
    }));

    return {
      engineId: req.engineId,
      title: `Profit & Loss (${req.basis})`,
      presetName: preset,
      basis: req.basis,
      generatedAt: new Date().toISOString(),
      emptyReason: rows.length === 0 ? 'empty_period' : 'ok',
      columns: [
        { key: 'section', label: 'Section', type: 'string' },
        { key: 'code', label: 'Code', type: 'string' },
        { key: 'account', label: 'Account', type: 'string' },
        { key: 'amount', label: 'Amount', type: 'number' },
      ],
      rows,
      totals: {
        revenue: amount(pnl.revenueMinor),
        expenses: amount(pnl.costOfSalesMinor + pnl.operatingExpensesMinor),
        netProfit: amount(pnl.netProfitMinor),
      },
    };
  }

  if (variant === 'balance_sheet') {
    const bsRows = tb.rows
      .filter((r) => r.category === 'asset' || r.category === 'liability' || r.category === 'equity')
      .map((r) => {
        const bal = r.category === 'asset' ? r.netDebitMinor - r.netCreditMinor : r.netCreditMinor - r.netDebitMinor;

        return { group: r.category.toUpperCase(), code: r.accountCode, account: r.accountName, ...window.values(r.accountCode, bal), balance: amount(bal) };
      });
    const assetsTotal = tb.rows.filter((r) => r.category === 'asset').reduce((a, r) => a + r.netDebitMinor - r.netCreditMinor, 0n);
    const liabEqTotal =
      tb.rows.filter((r) => r.category === 'liability' || r.category === 'equity').reduce((a, r) => a + r.netCreditMinor - r.netDebitMinor, 0n) +
      pnl.netProfitMinor;

    return {
      engineId: req.engineId,
      title: `Balance Sheet (${req.basis})`,
      presetName: preset,
      basis: req.basis,
      generatedAt: new Date().toISOString(),
      emptyReason: bsRows.length === 0 ? 'empty_period' : 'ok',
      columns: [
        { key: 'group', label: 'Group', type: 'string' },
        { key: 'code', label: 'Code', type: 'string' },
        { key: 'account', label: 'Account', type: 'string' },
        ...window.columns, { key: 'balance', label: 'Balance', type: 'number' },
      ],
      rows: [
        ...bsRows,
        { group: 'EQUITY', code: 'CY-PNL', account: 'Current Period Net Profit / (Loss)',
          ...window.values('CY-PNL', pnl.netProfitMinor), balance: amount(pnl.netProfitMinor) },
      ],
      totals: { assets: amount(assetsTotal), liabilitiesAndEquity: amount(liabEqTotal), balanced: assetsTotal === liabEqTotal ? 'Yes' : 'No' },
    };
  }

  const rows = tb.rows.map((r) => ({
    code: r.accountCode,
    account: r.accountName,
    category: r.category, ...window.values(r.accountCode, r.netDebitMinor - r.netCreditMinor),
    debit: amount(r.netDebitMinor),
    credit: amount(r.netCreditMinor),
  }));

  return {
    engineId: req.engineId,
    title: `Trial Balance (${req.basis})`,
    presetName: preset,
    basis: req.basis,
    generatedAt: new Date().toISOString(),
    emptyReason: rows.length === 0 ? 'empty_period' : 'ok',
    columns: [
      { key: 'code', label: 'Code', type: 'string' },
      { key: 'account', label: 'Account', type: 'string' },
      { key: 'category', label: 'Category', type: 'string' }, ...window.columns,
      { key: 'debit', label: 'Debit', type: 'number' },
      { key: 'credit', label: 'Credit', type: 'number' },
    ],
    rows,
    totals: {
      debit: amount(tb.totalClosingDebitMinor),
      credit: amount(tb.totalClosingCreditMinor),
      balanced: tb.isBalanced ? 'Balanced' : 'Unbalanced',
    },
  };
}
