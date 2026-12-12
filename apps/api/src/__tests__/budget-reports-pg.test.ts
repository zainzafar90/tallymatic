import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { addDaysIso } from '@tezaccount/accounting-core';
import { accounts, organizations, withTenantTx } from '@tezaccount/db';
import { NOMINAL_CODES as codes } from '../modules/ledger/nominal-codes.js';
import { executeReportEngine } from '../modules/reports/report-runner.service.js';
import type { ReportExecutionResult } from '../modules/reports/report-types.js';
import { db, shop, today } from './workflow-shop.fixture.js';

const engineId = 'budget_variance';
const comparative = 'budget_profit_comparative';
const projectReport = 'project_budget_comparative';

describe.skipIf(!process.env.RUN_PG_TESTS)('Budget statement scopes', () => {
  it('selects fiscal and project budgets, preserves annual allocations and isolates dated actuals', async () => {
    const { request, past, orgId } = await shop();
    const post = async <T>(path: string, payload: object) => {
      const response = await request(path, payload);

      expect(response.ok, await response.clone().text()).toBe(true);

      return await response.json() as T;
    };
    const run = async (presetName: string, filters = {}) => {
      const result = await post<{ report: ReportExecutionResult }>('reports/run', { engineId, presetName, ...filters });

      return result.report;
    };

    await post('platform/plan', { planCode: 'executive', billingCycle: 'monthly' });
    expect((await run('budget_variance')).emptyReason).toBe('missing_prerequisite');

    const { project } = await post<{ project: { id: string } }>('projects-budgets/projects', {
      code: 'OFF', name: 'Office', budgetMajor: '2000',
    });
    const budget = async (name: string, target: string, projectId?: string) => {
      const result = await post<{ budget: { id: string } }>('projects-budgets/budgets', {
        name, projectId, fiscalYear: 'Test', startDate: past, endDate: today, lines: [
          { accountCode: codes.SALES_INCOME, annualBudgetMajor: target },
          { accountCode: codes.OPERATING_EXPENSE, annualBudgetMajor: '10' },
        ],
      });

      return result.budget.id;
    };
    await post('projects-budgets/budgets', {
      name: 'Prior', fiscalYear: 'Earlier', startDate: addDaysIso(past, -8), endDate: addDaysIso(past, -2),
      lines: [{ accountCode: codes.SALES_INCOME, annualBudgetMajor: '32' }],
    });

    const fiscalId = await budget('Fiscal', '300');

    expect((await run('budget_profit_detail', { fromDate: today })).rows[0]?.budgetName).toBe('Fiscal');
    expect((await run('budget_profit_detail', { toDate: addDaysIso(past, -5) })).rows[0]?.budgetName).toBe('Prior');
    expect((await run('budget_profit_detail')).rows[0]?.budgetName).toBe('Fiscal');

    const budgetId = await budget('Office Plan', '200', project.id);
    const journal = (entryDate: string, accountCode: string, value: string, projectId?: string) => post('accounting/journals', {
      entryDate, memo: 'Office activity', lines: [
        { accountCode: codes.CURRENT_BANK, debitMajor: value, projectId },
        { accountCode, creditMajor: value, projectId },
      ],
    });

    await journal(past, codes.SALES_INCOME, '75', project.id);
    await journal(today, codes.SALES_INCOME, '90.01', project.id);
    await journal(today, codes.FX_REALIZED_GAIN, '0.03', project.id);
    await journal(today, codes.SALES_INCOME, '100');

    const legacy = await run('budget_variance');
    const detail = await run('budget_profit_detail', { budgetId, fromDate: today });
    const comparison = await run(comparative, { budgetId: fiscalId, fromDate: today });
    const scoped = await run(projectReport, { budgetId, projectId: project.id, fromDate: today });

    expect(legacy.totals).toEqual({ netBudget: 290, netActual: 265.01 });
    expect(legacy.columns.map(c => c.key)).toEqual(['code', 'account', 'budget', 'actual', 'variance']);
    expect(detail.rows).toMatchObject([
      { code: codes.SALES_INCOME, category: 'income', budget: 200, credit: 90.01, actual: 90.01, fromDate: today, toDate: today },
      { code: codes.OPERATING_EXPENSE, category: 'expense', budget: 10, actual: 0 },
    ]);
    expect(comparison.totals).toMatchObject({ netBudget: 290, netActual: 190.04 });
    expect(scoped.totals).toMatchObject({ netBudget: 190, netActual: 90.04 });
    expect(scoped.rows).toContainEqual(expect.objectContaining({ code: codes.FX_REALIZED_GAIN, project: 'Office', budget: 0, actual: 0.03, variance: 0.03 }));
    expect((await run(projectReport, { projectId: project.id })).totals.netActual).toBe(165.04);
    expect((await run(projectReport, { budgetId, fromDate: addDaysIso(past, -3), toDate: addDaysIso(today, 3) })).rows[0])
      .toMatchObject({ fromDate: past, toDate: today, actual: 165.01, budget: 200 });
    const { project: second } = await post<{ project: { id: string } }>('projects-budgets/projects', {
      code: 'SHOP', name: 'Shop', budgetMajor: '450',
    });
    const secondId = await budget('Shop plan', '40.01', second.id);
    const budgetIds = [budgetId, secondId];

    await journal(today, codes.SALES_INCOME, '9.97', second.id);
    const listed = {
      engineId, basis: 'accrual' as const, dataset: 'sales' as const, organizationId: orgId, actorRole: 'manager' as const,
      actorPermissions: { budget_variance: ['view'], project_master: ['view'], cost_visibility: ['view'] },
    };

    await expect(executeReportEngine(db, { ...listed, presetName: comparative, budgetId })).rejects.toThrow(/Budget not found/);
    await expect(executeReportEngine(db, { ...listed, presetName: projectReport, budgetIds })).rejects.toThrow(/Project Profit/);
    const pair = await run(projectReport, { budgetIds, fromDate: today });

    expect(pair.totals).toEqual({ netBudget: 220.01, netActual: 100.01 });
    expect(pair.rows.filter(row => row.project === 'Office')).toEqual(scoped.rows);
    expect(pair.rows).toContainEqual(expect.objectContaining({ project: 'Shop', actual: 9.97, variance: -30.04 }));
    expect((await run(projectReport, { budgetIds, basis: 'cash' })).totals.netBudget).toBe(220.01);
    const next = await post<{ budget: { id: string } }>('projects-budgets/budgets', {
      name: 'Office revised', projectId: project.id, fiscalYear: 'Test', startDate: today, endDate: today,
      lines: [{ accountCode: codes.SALES_INCOME, annualBudgetMajor: '35' }],
    });

    expect((await run(projectReport, { budgetIds: [next.budget.id, secondId] })).totals).toEqual({});
    const multi = { engineId, presetName: projectReport, budgetIds };

    for (const bad of [{ projectId: project.id }, { budgetId }, { presetName: comparative }, { budgetIds: [budgetId, fiscalId] },
      { budgetIds: [budgetId, next.budget.id] }, { budgetIds: [budgetId, budgetId.toUpperCase()] }]) {
      expect((await request('reports/run', { ...multi, ...bad })).status).toBe(400);
    }

    expect((await request('reports/run', { ...multi, budgetIds: [secondId, crypto.randomUUID()] })).status).toBe(404);
    const csv = await request('reports/export', { ...multi, format: 'csv' });

    expect(csv.status).toBe(200);
    expect(await csv.text()).toMatch(/Shop plan/);
    expect((await request('reports/run', { engineId, presetName: comparative, budgetId, toDate: addDaysIso(past, -1) })).status).toBe(400);
    expect((await request('reports/run', { engineId, presetName: projectReport, budgetId: fiscalId })).status).toBe(400);
    expect((await request('reports/run', { engineId, presetName: projectReport, budgetId, projectId: crypto.randomUUID() })).status).toBe(400);
    expect((await request('reports/run', { engineId, budgetId: crypto.randomUUID() })).status).toBe(404);
    expect((await request('reports/run', { engineId: 'sales_register', budgetId })).status).toBe(400);
    expect((await request('reports/export', { engineId, presetName: comparative, budgetId, format: 'csv' })).status).toBe(200);
  });

  it('keeps three-digit budget values and enforces permissions, plan and cost visibility', async () => {
    const { request, orgId, past } = await shop();
    const input = { engineId, organizationId: orgId, dataset: 'sales', basis: 'accrual', actorRole: 'manager' } as const;

    await expect(executeReportEngine(db, input)).rejects.toThrow(/plan/);
    await expect(executeReportEngine(db, { ...input, actorPermissions: { general_reports: ['view'] } })).rejects.toThrow(/udget/);
    await expect(executeReportEngine(db, {
      ...input, presetName: projectReport, actorPermissions: { budget_variance: ['view'] },
    })).rejects.toThrow(/roject/);
    await expect(executeReportEngine(db, { ...input, hideCostAndMargin: true })).rejects.toThrow(/Cost and margin/);

    await request('platform/plan', { planCode: 'executive', billingCycle: 'monthly' });
    await withTenantTx(db, orgId, async tx => {
      await tx.update(organizations).set({ baseCurrency: 'KWD' }).where(eq(organizations.id, orgId));
      await tx.update(accounts).set({ currencyCode: 'KWD' }).where(eq(accounts.organizationId, orgId));
    });
    const response = await request('projects-budgets/budgets', {
      name: 'Precision', fiscalYear: 'Test', startDate: past, endDate: today,
      lines: [{ accountCode: codes.SALES_INCOME, annualBudgetMajor: '1.235' }],
    });

    expect(response.status, await response.clone().text()).toBe(201);
    expect((await executeReportEngine(db, input)).totals.netBudget).toBe(1.235);
  });
});
