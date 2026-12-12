import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lte } from 'drizzle-orm';
import {
  computeBudgetVariance,
  type LedgerAccount,
} from '@tezaccount/accounting-core';
import {
  accounts,
  budgets,
  projects,
  type TezAccountTx,
} from '@tezaccount/db';
import { minorToNumber, resolveReportVariant, type AccountCategory } from '@tezaccount/shared';
import { DomainError, NotFoundError } from '../../infra/errors.js';
import { resolveOrgBaseCurrencyTx } from '../fx/fx-context.helper.js';
import { deriveProfitAndLossFromTb, queryAccrualTrialBalanceSqlTx } from '../ledger/ledger-sql-aggregate.helper.js';
import { cashTrialBalance } from './ledger-activity.query.js';
import { runBankReport } from './bank-report.js';
import { runBusinessUnitSettlementReportTx } from './engines-treasury-units.helper.js';
import { reportTable } from './report-table.js';
import type { ReportExecutionResult, ReportRunRequest } from './report-types.js';

export async function runTreasuryAndBudgetEngine(
  tx: TezAccountTx,
  req: ReportRunRequest,
  hideCost: boolean,
  canViewProjectPnl: boolean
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
  const ids = req.budgetIds ?? (req.budgetId ? [req.budgetId] : undefined);
  const selected = await tx.select({ budget: budgets, project: projects.name }).from(budgets)
    .leftJoin(projects, and(eq(projects.organizationId, org), eq(projects.id, budgets.projectId)))
    .where(and(
      canViewProjectPnl ? undefined : isNull(budgets.projectId),
      eq(budgets.organizationId, org), ids ? inArray(budgets.id, ids) : undefined,
      !ids && req.fromDate ? gte(budgets.endDate, req.fromDate) : undefined,
      !ids && req.toDate ? lte(budgets.startDate, req.toDate) : undefined,
      !ids && byProject ? isNotNull(projects.id) : undefined,
      !ids && req.projectId ? eq(projects.id, req.projectId) : undefined
    )).orderBy(desc(budgets.startDate), asc(isNotNull(budgets.projectId)), desc(budgets.createdAt), asc(budgets.id)).limit(ids?.length ?? 1);

  if (ids && selected.length !== ids.length) {
    throw new NotFoundError('Budget not found');
  }

  if (!selected.length) {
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

  const seen = new Set<string>();
  const scopes = selected.map(({ budget, project }) => {
    if (byProject && (!project || (req.projectId && req.projectId !== budget.projectId))) {
      throw new DomainError('Select a budget for the requested project', 400, 'BUDGET_PROJECT_MISMATCH');
    }

    const fromDate = req.fromDate && req.fromDate > budget.startDate ? req.fromDate : budget.startDate;
    const toDate = req.toDate && req.toDate < budget.endDate ? req.toDate : budget.endDate;

    if (fromDate > toDate) {
      throw new DomainError('Actual dates must overlap the budget period', 400, 'BUDGET_PERIOD_MISMATCH');
    }

    if (budget.projectId && seen.has(budget.projectId)) {
      throw new DomainError('Choose only one Budget per Project', 400, 'DUPLICATE_BUDGET_PROJECT');
    }

    if (budget.projectId) {
      seen.add(budget.projectId);
    }

    return { budget, project, fromDate, toDate };
  });
  const { baseDigits } = await resolveOrgBaseCurrencyTx(tx, org);
  const amount = (minor: bigint) => minorToNumber(minor, baseDigits);
  const acctRows = await tx.select({
    id: accounts.id, code: accounts.code, name: accounts.name, category: accounts.category, isBankOrCash: accounts.isBankOrCash,
  }).from(accounts).where(eq(accounts.organizationId, org)).orderBy(asc(accounts.code));
  const catalog = new Map<string, LedgerAccount>(
    acctRows.map(a => [a.code, { code: a.code, name: a.name, category: a.category as AccountCategory }])
  );

  const legacy = variant === 'budget_variance';
  const detail = variant === 'budget_profit_detail';
  const rows: ReportExecutionResult['rows'] = [];
  const periods = new Set<string>();
  let netBudget = 0n;
  let netActual = 0n;

  for (const { budget, project, fromDate, toDate } of scopes) {
    const scope = {
      fromDate, toDate, businessUnitId: budget.businessUnitId ?? undefined, projectId: budget.projectId ?? undefined,
    };
    const tb = req.basis === 'accrual'
      ? await queryAccrualTrialBalanceSqlTx(tx, { ...scope, organizationId: org, acctRows })
      : await cashTrialBalance(tx, { ...req, ...scope }, acctRows, true);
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

    netBudget += variance.netBudgetProfitMinor;
    netActual += variance.netActualProfitMinor;
    periods.add([budget.startDate, budget.endDate, fromDate, toDate].join('/'));
    const balances = new Map(tb.rows.map(r => [r.accountCode, r]));

    for (const r of variance.rows) {
      const line = balances.get(r.accountCode);

      rows.push({
        code: r.accountCode, account: r.accountName, budget: amount(r.budgetMinor),
        actual: amount(r.actualMinor), variance: amount(r.varianceMinor),
        ...legacy ? {} : { category: r.category, fromDate, toDate, budgetName: budget.name },
        ...byProject ? { project } : {},
        ...detail ? { debit: amount(line?.grossDebitMinor ?? 0n), credit: amount(line?.grossCreditMinor ?? 0n) } : {},
      });
    }
  }

  const totals = { netBudget: amount(netBudget), netActual: amount(netActual) };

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
  ], rows, periods.size === 1 ? totals : {});

  if (scopes.length !== 1 || !scopes[0]) {
    return report;
  }

  const { budget, fromDate, toDate } = scopes[0];
  const dates = req.fromDate || req.toDate ? ' (' + fromDate + ' – ' + toDate + ')' : '';
  const name = budget.name + dates;

  return {
    ...report, title: (legacy ? 'Budget vs Actual' : report.title) + ' — ' + name,
    titleParams: { budget: name }, presetName: req.presetName ?? report.presetName,
  };
}
