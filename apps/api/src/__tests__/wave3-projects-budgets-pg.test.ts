import { describe, expect, it } from 'vitest';
import { createDb } from '@tallymatic/db';
import { createApp } from '../app.js';
import { todayIsoDate } from '../infra/tenant-context.js';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tallymatic_admin@127.0.0.1:5435/tallymatic';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tallymatic_app:tallymatic_app_dev@127.0.0.1:5435/tallymatic';

function postJson(app: ReturnType<typeof createApp>, path: string, body: unknown) {
  return app.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Wave 3 Slice 3.3 — Projects P&L & Fiscal Budgets Variance', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('tags journal lines to a project, computes live Project P&L, and evaluates Budget vs Actual variance', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const tenant = await bootstrapTenantOrg(adminDb, { name: `ProjCo ${suffix}`, slug: `prj-${suffix}` });
    const ownerId = await ensureOrgOwnerUser(adminDb, tenant.org.id, `prj-${suffix}@tallymatic.pk`);
    const app = createApp({
      db: appDb,
      adminDb,
      resolveSession: async () => ({
        organizationId: tenant.org.id,
        actorId: ownerId,
        actorRole: 'owner',
        canOverrideWarranty: true,
        isOrgAdmin: true,
      }),
    });

    const prjRes = await postJson(app, '/api/projects-budgets/projects', {
      code: 'PRJ-HALL',
      name: 'Hall Road Flagship Fitout',
      budgetMajor: 100000,
      startDate: '2026-07-01',
      endDate: '2027-06-30',
    });
    expect(prjRes.status).toBe(201);
    const { project } = (await prjRes.json()) as { project: { id: string } };

    /* Post project-tagged revenue and expense */
    expect((await postJson(app, '/api/accounting/journals', {
      entryDate: today,
      memo: 'Project milestone revenue and maintenance',
      lines: [
        { accountCode: NOMINAL_CODES.CURRENT_BANK, debitMajor: 80000, projectId: project.id },
        { accountCode: NOMINAL_CODES.SALES_INCOME, creditMajor: 80000, projectId: project.id },
      ],
    })).status).toBe(201);
    expect((await postJson(app, '/api/accounting/journals', {
      entryDate: today,
      memo: 'Project site maintenance expense',
      lines: [
        { accountCode: NOMINAL_CODES.OFFICE_MAINTENANCE, debitMajor: 30000, projectId: project.id },
        { accountCode: NOMINAL_CODES.CURRENT_BANK, creditMajor: 30000, projectId: project.id },
      ],
    })).status).toBe(201);

    /* Create project-scoped fiscal budget */
    expect((await postJson(app, '/api/projects-budgets/budgets', {
      name: 'Fitout FY26-27 Budget',
      fiscalYear: 'FY2026-27',
      startDate: '2026-07-01',
      endDate: '2027-06-30',
      projectId: project.id,
      lines: [
        { accountCode: NOMINAL_CODES.SALES_INCOME, annualBudgetMajor: 60000 },
        { accountCode: NOMINAL_CODES.OFFICE_MAINTENANCE, annualBudgetMajor: 25000 },
      ],
    })).status).toBe(201);

    const overview = (await (await app.request('/api/projects-budgets/overview')).json()) as {
      projects: Array<{ code: string; revenue: number; operatingExpenses: number; netProfit: number; budgetUsedPct: number }>;
      budgets: Array<{
        rows: Array<{ accountCode: string; budget: number; actual: number; variance: number; favorable: boolean }>;
      }>;
    };

    expect(overview.projects[0]?.revenue).toBe(80000);
    expect(overview.projects[0]?.operatingExpenses).toBe(30000);
    expect(overview.projects[0]?.netProfit).toBe(50000);
    expect(overview.projects[0]?.budgetUsedPct).toBe(30);

    const rows = overview.budgets[0]?.rows ?? [];
    const salesRow = rows.find((r) => r.accountCode === NOMINAL_CODES.SALES_INCOME);
    const expRow = rows.find((r) => r.accountCode === NOMINAL_CODES.OFFICE_MAINTENANCE);

    expect(salesRow?.variance).toBe(20000);
    expect(salesRow?.favorable).toBe(true);
    expect(expRow?.variance).toBe(-5000);
    expect(expRow?.favorable).toBe(false);
  });
});
