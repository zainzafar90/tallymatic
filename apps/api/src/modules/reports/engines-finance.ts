import { asc, eq } from 'drizzle-orm';
import { computeProfitAndLoss, computeTrialBalance, type LedgerAccount, type ProfitAndLossReport, type TrialBalanceReport } from '@tallymatic/accounting-core';
import { accounts, journalEntries, journalLines, type TallymaticTx } from '@tallymatic/db';
import { minorToNumber, resolveReportVariant, type AccountCategory } from '@tallymatic/shared';
import { DomainError } from '../../infra/errors.js';
import { assertOrgBranchTx } from '../../infra/request-branch.js';
import { assembleJournalEntries } from '../ledger/accounting-rows.helper.js';
import { buildCashSettlementLinksTx } from '../ledger/cash-basis-links.js';
import { deriveProfitAndLossFromTb, queryAccrualTrialBalanceSqlTx } from '../ledger/ledger-sql-aggregate.helper.js';
import { buildLedgerActivityReport } from './engines-ledger-activity.helper.js';
import type { ReportExecutionResult, ReportRunRequest } from './report-types.js';

export async function runFinancialStatementsEngine(
  tx: TallymaticTx,
  req: ReportRunRequest,
  canViewBanks = true,
  staleMonthsOut?: Set<string>
): Promise<ReportExecutionResult> {
  if (req.branchId) {
    await assertOrgBranchTx(tx, req.organizationId, req.branchId, { activeOnly: false });
  }

  const acctRows = await tx
    .select({ id: accounts.id, code: accounts.code, name: accounts.name, category: accounts.category, isBankOrCash: accounts.isBankOrCash })
    .from(accounts)
    .where(eq(accounts.organizationId, req.organizationId))
    .orderBy(asc(accounts.code));
  const preset = req.presetName ?? 'Trial Balance';
  const variant = resolveReportVariant(req.engineId, preset);

  if (req.branchId && variant === 'balance_sheet') {
    throw new DomainError('Balance sheet cannot be filtered by branch', 400, 'BRANCH_FILTER_UNSUPPORTED');
  }

  const effectiveFromDate = variant === 'balance_sheet' ? undefined : req.fromDate;

  let tb: TrialBalanceReport;
  let pnl: ProfitAndLossReport;

  if (req.engineId !== 'ledger_activity' && req.basis === 'accrual') {
    tb = await queryAccrualTrialBalanceSqlTx(tx, {
      organizationId: req.organizationId,
      acctRows,
      fromDate: effectiveFromDate,
      toDate: req.toDate,
      businessUnitId: req.businessUnitId,
      branchId: req.branchId,
      projectId: req.projectId,
      excludeBankAccounts: !canViewBanks,
      staleMonthsOut,
    });
    pnl = deriveProfitAndLossFromTb(tb, req.businessUnitId);
  } else {
    const [entryRows, rawLineRows] = await Promise.all([
      tx.select().from(journalEntries).where(eq(journalEntries.organizationId, req.organizationId)),
      tx.select().from(journalLines).where(eq(journalLines.organizationId, req.organizationId)),
    ]);
    const bankIds = new Set(acctRows.filter((a) => a.isBankOrCash).map((a) => a.id));
    const visibleLineRows = canViewBanks ? rawLineRows : rawLineRows.filter((l) => !bankIds.has(l.accountId));
    const lineRows = req.branchId ? visibleLineRows.filter((l) => l.branchId === req.branchId) : visibleLineRows;
    const codeById = new Map(acctRows.map((a) => [a.id, a.code]));
    const nameById = new Map(acctRows.map((a) => [a.id, a.name]));

    if (req.engineId === 'ledger_activity') {
      return buildLedgerActivityReport({ req, variant, entryRows, lineRows, codeById, nameById });
    }

    const catalog = new Map<string, LedgerAccount>(
      acctRows.map((a) => [a.code, { code: a.code, name: a.name, category: a.category as AccountCategory }])
    );
    const entries = assembleJournalEntries(entryRows, lineRows, codeById);
    const cashSettlements =
      req.basis === 'cash'
        ? await buildCashSettlementLinksTx(tx, { fromDate: effectiveFromDate, toDate: req.toDate })
        : undefined;
    const filter = {
      basis: req.basis,
      fromDate: effectiveFromDate,
      toDate: req.toDate,
      businessUnitId: req.businessUnitId,
      projectId: req.projectId,
      cashSettlements,
    };

    tb = computeTrialBalance(entries, catalog, filter);
    pnl = computeProfitAndLoss(entries, catalog, filter);
  }

  if (variant === 'profit_and_loss') {
    const rows = pnl.lines.map((r) => ({
      section: r.category === 'income' ? 'Income' : 'Expense',
      code: r.accountCode,
      account: r.accountName,
      amount: minorToNumber(r.amountMinor),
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
        revenue: minorToNumber(pnl.revenueMinor),
        expenses: minorToNumber(pnl.costOfSalesMinor + pnl.operatingExpensesMinor),
        netProfit: minorToNumber(pnl.netProfitMinor),
      },
    };
  }

  if (variant === 'balance_sheet') {
    const bsRows = tb.rows
      .filter((r) => r.category === 'asset' || r.category === 'liability' || r.category === 'equity')
      .map((r) => {
        const bal = r.category === 'asset' ? r.netDebitMinor - r.netCreditMinor : r.netCreditMinor - r.netDebitMinor;

        return { group: r.category.toUpperCase(), code: r.accountCode, account: r.accountName, balance: minorToNumber(bal) };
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
        { key: 'balance', label: 'Balance', type: 'number' },
      ],
      rows: [
        ...bsRows,
        { group: 'EQUITY', code: 'CY-PNL', account: 'Current Period Net Profit / (Loss)', balance: minorToNumber(pnl.netProfitMinor) },
      ],
      totals: { assets: minorToNumber(assetsTotal), liabilitiesAndEquity: minorToNumber(liabEqTotal), balanced: assetsTotal === liabEqTotal ? 'Yes' : 'No' },
    };
  }

  const rows = tb.rows.map((r) => ({
    code: r.accountCode,
    account: r.accountName,
    category: r.category,
    debit: minorToNumber(r.netDebitMinor),
    credit: minorToNumber(r.netCreditMinor),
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
      { key: 'category', label: 'Category', type: 'string' },
      { key: 'debit', label: 'Debit', type: 'number' },
      { key: 'credit', label: 'Credit', type: 'number' },
    ],
    rows,
    totals: {
      debit: minorToNumber(tb.totalClosingDebitMinor),
      credit: minorToNumber(tb.totalClosingCreditMinor),
      balanced: tb.isBalanced ? 'Balanced' : 'Unbalanced',
    },
  };
}
