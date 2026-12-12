import { and, asc, desc, eq, gte, isNotNull, lte } from 'drizzle-orm';
import {
  computeBudgetVariance,
  computeTrialBalance,
  type LedgerAccount,
} from '@tezaccount/accounting-core';
import {
  accounts,
  budgets,
  journalEntries,
  journalLines,
  projects,
  type TezAccountTx,
} from '@tezaccount/db';
import { minorToNumber, resolveReportVariant, type AccountCategory } from '@tezaccount/shared';
import { DomainError, NotFoundError } from '../../infra/errors.js';
import { resolveOrgBaseCurrencyTx } from '../fx/fx-context.helper.js';
import { deriveProfitAndLossFromTb, queryAccrualTrialBalanceSqlTx } from '../ledger/ledger-sql-aggregate.helper.js';
import { assembleJournalEntries } from '../ledger/accounting-rows.helper.js';
import { buildCashSettlementLinksTx } from '../ledger/cash-basis-links.js';
import { runBankReport } from './bank-report.js';
import { runBusinessUnitSettlementReportTx } from './engines-treasury-units.helper.js';
import { reportTable } from './report-table.js';
import type { ReportExecutionResult, ReportRunRequest } from './report-types.js';

export async function runTreasuryAndBudgetEngine(
  tx: TezAccountTx,
  req: ReportRunRequest,
  hideCost = false
): Promise<ReportExecutionResult> {
  const variant = resolveReportVariant(req.engineId, req.presetName);

  if (req.engineId === 'business_unit_settlement') {
    return runBusinessUnitSettlementReportTx(tx, req, variant, hideCost);
  }

  if (req.engineId === 'cash_bank_reconciliation') {
    return runBankReport(tx, req, variant, hideCost);
  }

  const org = req.organizationId;
  const byProject = variant === 'project_budget_comparative';
  const [selected] = await tx.select({ budget: budgets, project: projects.name }).from(budgets)
    .leftJoin(projects, and(eq(projects.organizationId, org), eq(projects.id, budgets.projectId)))
    .where(and(
      eq(budgets.organizationId, org), req.budgetId ? eq(budgets.id, req.budgetId) : undefined,
      !req.budgetId && req.fromDate ? gte(budgets.endDate, req.fromDate) : undefined,
      !req.budgetId && req.toDate ? lte(budgets.startDate, req.toDate) : undefined,
      !req.budgetId && byProject ? isNotNull(projects.id) : undefined,
      !req.budgetId && req.projectId ? eq(projects.id, req.projectId) : undefined
    )).orderBy(desc(budgets.startDate), asc(isNotNull(budgets.projectId)), desc(budgets.createdAt), asc(budgets.id)).limit(1);

  if (!selected && req.budgetId) {
    throw new NotFoundError('Budget not found');
  }

  if (!selected) {
    return {
      engineId: req.engineId,
      title: 'Budget vs Actual Variance',
      presetName: req.presetName ?? 'Budget Income Statement',
      basis: req.basis,
      generatedAt: new Date().toISOString(),
      emptyReason: 'missing_prerequisite',
      nextStepHint: 'Create a fiscal budget in Projects & Budgets before running Budget Variance.',
      hintCode: 'budget_setup',
      columns: [{ key: 'account', label: 'Account', type: 'string' }],
      rows: [],
      totals: {},
    };
  }

  const { budget, project } = selected;

  if (byProject && (!project || (req.projectId && req.projectId !== budget.projectId))) {
    throw new DomainError('Select a budget for the requested project', 400, 'BUDGET_PROJECT_MISMATCH');
  }

  const fromDate = req.fromDate && req.fromDate > budget.startDate ? req.fromDate : budget.startDate;
  const toDate = req.toDate && req.toDate < budget.endDate ? req.toDate : budget.endDate;

  if (fromDate > toDate) {
    throw new DomainError('Actual dates must overlap the budget period', 400, 'BUDGET_PERIOD_MISMATCH');
  }

  const { baseDigits } = await resolveOrgBaseCurrencyTx(tx, org);
  const amount = (minor: bigint) => minorToNumber(minor, baseDigits);
  const scope = {
    fromDate, toDate, businessUnitId: budget.businessUnitId ?? undefined, projectId: budget.projectId ?? undefined,
  };
  const acctRows = await tx.select({
    id: accounts.id, code: accounts.code, name: accounts.name, category: accounts.category, isBankOrCash: accounts.isBankOrCash,
  }).from(accounts).where(eq(accounts.organizationId, org)).orderBy(asc(accounts.code));
  const catalog = new Map<string, LedgerAccount>(
    acctRows.map(a => [a.code, { code: a.code, name: a.name, category: a.category as AccountCategory }])
  );

  async function trialBalance() {
    if (req.basis === 'accrual') {
      return queryAccrualTrialBalanceSqlTx(tx, { ...scope, organizationId: org, acctRows });
    }

    const entryRows = await tx.select().from(journalEntries).where(eq(journalEntries.organizationId, org));
    const lineRows = await tx.select().from(journalLines).where(eq(journalLines.organizationId, org));
    const entries = assembleJournalEntries(entryRows, lineRows, new Map(acctRows.map(a => [a.id, a.code])));
    const cashSettlements = await buildCashSettlementLinksTx(tx, org, { fromDate, toDate });

    return computeTrialBalance(entries, catalog, { ...scope, basis: req.basis, cashSettlements });
  }

  const tb = await trialBalance();
  const pnl = deriveProfitAndLossFromTb(tb);
  const actuals = new Map(pnl.lines.map(r => [r.accountCode, r.amountMinor]));
  const planned = new Map(budget.linesJson.map(l => [l.accountCode, BigInt(l.annualBudgetMinor)]));
  const comparison = byProject || variant === 'budget_profit_comparative';
  const codes = new Set([...planned.keys(), ...comparison ? actuals.keys() : []]);
  const variance = computeBudgetVariance([...codes].map(accountCode => {
    const acct = catalog.get(accountCode);

    return {
      accountCode, accountName: acct?.name ?? accountCode, category: acct?.category ?? 'expense',
      budgetMinor: planned.get(accountCode) ?? 0n, actualMinor: actuals.get(accountCode) ?? 0n,
    };
  }));
  const totals = { netBudget: amount(variance.netBudgetProfitMinor), netActual: amount(variance.netActualProfitMinor) };
  const legacy = variant === 'budget_variance';
  const detail = variant === 'budget_profit_detail';
  const balances = new Map(tb.rows.map(r => [r.accountCode, r]));
  const rows = variance.rows.map(r => {
    const line = balances.get(r.accountCode);

    return {
      code: r.accountCode, account: r.accountName, budget: amount(r.budgetMinor),
      actual: amount(r.actualMinor), variance: amount(r.varianceMinor),
      ...legacy ? {} : { category: r.category, fromDate, toDate, budgetName: budget.name },
      ...byProject ? { project } : {},
      ...detail ? { debit: amount(line?.grossDebitMinor ?? 0n), credit: amount(line?.grossCreditMinor ?? 0n) } : {},
    };
  });
  const report = reportTable(req, [
    ...byProject ? [{ key: 'project', label: 'Project' }] : [],
    ...legacy ? [] : [
      { key: 'budgetName', label: 'Budget Name' }, { key: 'fromDate', label: 'Actual From' },
      { key: 'toDate', label: 'Actual To' }, { key: 'category', label: 'Category' },
    ],
    { key: 'code', label: 'Code', type: 'string' }, { key: 'account', label: 'Account', type: 'string' },
    ...detail ? [{ key: 'debit', label: 'Debit', type: 'number' as const }, { key: 'credit', label: 'Credit', type: 'number' as const }] : [],
    legacy ? { key: 'budget', label: 'Budget', type: 'number' } : { key: 'budget', label: 'Full Budget', type: 'number' },
    { key: 'actual', label: 'Actual', type: 'number' }, { key: 'variance', label: 'Variance', type: 'number' },
  ], rows, totals);
  const dates = req.fromDate || req.toDate ? ' (' + fromDate + ' – ' + toDate + ')' : '';
  const name = budget.name + dates;

  return {
    ...report, title: (legacy ? 'Budget vs Actual' : report.title) + ' — ' + name,
    titleParams: { budget: name }, presetName: req.presetName ?? report.presetName,
  };
}
