import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { accounts, branches, organizations, withTenantTx } from '@tezaccount/db';
import { REPORT_ENGINES, resolveReportVariant } from '@tezaccount/shared';
import { NOMINAL_CODES as codes } from '../modules/ledger/nominal-codes.js';
import { executeReportEngine } from '../modules/reports/report-runner.service.js';
import type { ReportExecutionResult } from '../modules/reports/report-types.js';
import { db, shop, today } from './workflow-shop.fixture.js';

const assets = 'fixed_assets';
const projects = 'projects_accounting';
const assembly = 'manufacturing_costing';

async function setup(engineId: string) {
  const f = await shop();

  async function post<T>(path: string, data: object) {
    const res = await f.request(path, data);

    expect(res.ok, await res.clone().text()).toBe(true);

    return await res.json() as T;
  }

  await post('platform/plan', { planCode: 'executive', billingCycle: 'monthly' });

  const [branch] = await withTenantTx(db, f.orgId, tx => tx.select().from(branches));

  async function report(presetName: string, filters = {}) {
    const { report } = await post<{ report: ReportExecutionResult }>('reports/run', { engineId, presetName, ...filters });

    return report;
  }

  return { ...f, branchId: branch?.id, post, report };
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Project, assembly and fixed asset reports', () => {
  it('runs and exports every variant, rejects hidden costs and limits banking access', async () => {
    const { request, orgId } = await setup(assets);
    const base = { organizationId: orgId, actorRole: 'manager', basis: 'accrual', dataset: 'sales' } as const;

    for (const engine of REPORT_ENGINES.filter(e => [projects, assets, assembly].includes(e.id))) {
      const engineId = engine.id;

      for (const preset of engine.presets) {
        const input = { engineId, presetName: preset.label };
        const res = await request('reports/run', input);

        expect(res.status, preset.variant + ' ' + await res.clone().text()).toBe(200);

        const { report } = await res.json() as { report: ReportExecutionResult };

        expect(resolveReportVariant(report.engineId, report.presetName)).toBe(preset.variant);

        const csv = await request('reports/export', { ...input, format: 'csv', locale: 'roman' });

        expect(csv.status, preset.variant).toBe(200);
        expect((await csv.text()).length).toBeGreaterThan(10);
      }

      await expect(executeReportEngine(db, { ...base, engineId, hideCostAndMargin: true })).rejects.toThrow(/Cost and margin/);
      await expect(executeReportEngine(db, { ...base, engineId, actorPermissions: { cost_visibility: ['view'] } })).rejects.toThrow(/access/);
    }

    const actorPermissions = { asset_reports: ['view'], project_pnl: ['view'], cost_visibility: ['view'] };

    for (const [engineId, presetName] of [[assets, 'asset_disposal_journals'], [projects, 'project_receipts']] as const) {
      await expect(executeReportEngine(db, { ...base, engineId, presetName, actorPermissions })).rejects.toThrow(/bank access/);
    }
  });

  it('ties posted depreciation and disposal legs to the correct asset, dates and book value', async () => {
    const { post, report, branchId, past, request } = await setup(assets);
    const { asset } = await post<{ asset: { id: string } }>('fixed-assets', {
      assetCode: 'FA-RIG', name: 'Laser Rig', category: 'Fixtures', acquisitionDate: past, costMajor: '1200',
      salvageMajor: '200', usefulLifeMonths: 10, depreciationMethod: 'slm', fundingAccountCode: codes.CURRENT_BANK,
    });

    await post('fixed-assets/depreciation/run', { periodYm: past.slice(0, 7), runDate: past });
    await post('fixed-assets/' + asset.id + '/dispose', { disposalDate: today, proceedsMajor: '1150' });

    const filter = { branchId, assetCategory: 'Fixtures', depreciationMethod: 'slm' };

    expect((await report('asset_details', filter)).rows).toMatchObject([{ life: 10, salvage: 200, last: past, disposed: today }]);
    expect((await report('asset_register', { fromDate: today })).rows).toMatchObject([{ openingDep: 100, nbv: 1100, status: 'disposed' }]);
    expect((await report('asset_details', { toDate: past })).rows).toMatchObject([{ disposed: null, status: 'active', nbv: 1100 }]);
    expect((await report('asset_depreciation', filter)).rows).toMatchObject([{ opening: 1200, depreciation: 100, nbv: 1100 }]);
    expect((await report('asset_depreciation_journals', filter)).totals).toMatchObject({ debit: 100, credit: 100 });
    expect((await report('asset_disposal', filter)).rows).toMatchObject([{ date: today, proceeds: 1150, gainLoss: 50, nbv: 1100 }]);
    expect((await report('asset_disposal_journals', filter)).totals).toMatchObject({ debit: 1250, credit: 1250 });
    expect((await report('asset_disposal_journals', { toDate: past })).rows).toEqual([]);
    expect((await report('asset_depreciation', { fromDate: today })).rows).toEqual([]);
    expect((await report('asset_depreciation_journals', { depreciationMethod: 'wdv' })).rows).toEqual([]);
    expect((await report('asset_details', { assetCategory: 'Vehicles' })).rows).toEqual([]);
    const groups = { assetCategories: ['Fixtures', 'Vehicles'], depreciationMethods: ['slm', 'wdv'] };

    expect((await report('asset_disposal', groups)).rows).toMatchObject([{ proceeds: 1150 }]);
    expect((await report('asset_disposal', { ...groups, depreciationMethods: ['wdv'] })).rows).toEqual([]);
    expect((await request('reports/run', { engineId: assets, branchId: crypto.randomUUID() })).status).toBe(400);
  });

  it('keeps consumption distinct from output, splitting materials, labor and overhead at posting cost', async () => {
    const { line, post, report, branchId, past } = await setup(assembly);
    const { product } = await post<{ product: { id: string } }>('masters/products', {
      code: 'KIT', name: 'Kit', productType: 'stock', purchaseCostMajor: '500', salePriceMajor: '750',
    });
    const { bom } = await post<{ bom: { id: string } }>('manufacturing/boms', {
      code: 'BOM-KIT', name: 'Display kit', finishedProductId: product.id, yieldQtyBase: 1, laborCostMajor: '12.33', overheadCostMajor: '3.17',
      components: [{ productId: line.productId, qtyPerBatch: 2 }],
    });

    for (const qtyProduced of [2, 1]) {
      await post('manufacturing/assembly-jobs', { bomId: bom.id, jobDate: today, qtyProduced });
    }

    const filter = { branchId, productId: product.id, status: 'completed' };

    expect((await report('assembly_jobs', filter)).rows).toHaveLength(2);
    expect((await report('assembly_components', filter)).totals).toMatchObject({ jobs: 2, total: 1200 });
    expect((await report('assembly_costs_daily', filter)).rows).toMatchObject([{ date: today, labor: 36.99, overhead: 9.51, totalCost: 1246.5 }]);
    expect((await report('assembly_costs_by_product', filter)).rows).toMatchObject([{ product: 'Kit', qtyProduced: 3, count: 2 }]);
    expect((await report('assembly_nominals', filter)).totals).toMatchObject({ debit: 1246.5, credit: 1246.5 });
    expect((await report('assembly_quantities', { movementType: 'produced' })).rows).toHaveLength(2);
    expect((await report('assembly_quantities_by_product', { productId: line.productId })).rows).toMatchObject([{ code: 'SKU1', consumed: 6, net: -6 }]);
    expect((await report('assembly_components', { categoryId: crypto.randomUUID() })).rows).toEqual([]);
    expect((await report('assembly_nominals', { toDate: past })).rows).toEqual([]);
  });

  it('reconciles JPY project balances and job cost against stored minor units', async () => {
    const { report, orgId, post, line } = await setup(projects);

    await withTenantTx(db, orgId, async tx => {
      await tx.update(organizations).set({ baseCurrency: 'JPY' }).where(eq(organizations.id, orgId));
      await tx.update(accounts).set({ currencyCode: 'JPY' }).where(eq(accounts.organizationId, orgId));
    });

    const { project } = await post<{ project: { id: string } }>('projects-budgets/projects', {
      code: 'PRJ', name: 'Build', budgetMajor: '1000', startDate: today,
    });
    const projectId = project.id;

    await post('accounting/journals', {
      entryDate: today, memo: 'Project', lines: [
        { accountCode: codes.CURRENT_BANK, debitMinor: '312', projectId }, { accountCode: codes.SALES_INCOME, creditMinor: '312', projectId },
      ],
    });
    expect((await report('project_pnl')).rows).toMatchObject([{ budget: 1000, revenue: 312 }]);
    expect((await report('project_cash_summary')).rows).toMatchObject([{ net: 312 }]);

    const { product } = await post<{ product: { id: string } }>('masters/products', {
      code: 'KIT', name: 'Kit', productType: 'stock', purchaseCostMajor: '500', salePriceMajor: '750',
    });
    const { bom } = await post<{ bom: { id: string } }>('manufacturing/boms', {
      code: 'KIT', name: 'Kit', finishedProductId: product.id, yieldQtyBase: 1, laborCostMajor: '10', overheadCostMajor: '5',
      components: [{ productId: line.productId, qtyPerBatch: 1 }],
    });

    await post('manufacturing/assembly-jobs', { bomId: bom.id, jobDate: today, qtyProduced: 1, laborCostMajorOverride: '12' });
    expect((await report('assembly_jobs', { engineId: assembly })).rows).toMatchObject([{ materialCost: 20000, labor: 12, overhead: 5, totalCost: 20017 }]);
    expect((await report('assembly_nominals', { engineId: assembly })).totals).toMatchObject({ debit: 20017, credit: 20017 });
  });

  it('uses tagged legs only and carries forward earlier project cash without inflating period totals', async () => {
    const { report, post, orgId, branchId, past } = await setup(projects);
    const { project } = await post<{ project: { id: string } }>('projects-budgets/projects', {
      code: 'PRJ', name: 'Build', budgetMajor: '1000', startDate: past,
    });
    const projectId = project.id;

    await post('accounting/journals', {
      entryDate: past, memo: 'Project revenue', lines: [
        { accountCode: codes.CURRENT_BANK, debitMajor: '501.23', projectId }, { accountCode: codes.SALES_INCOME, creditMajor: '501.23', projectId },
      ],
    });
    await post('accounting/journals', {
      entryDate: today, memo: 'Project expenses', lines: [
        { accountCode: codes.OFFICE_MAINTENANCE, debitMajor: '100', projectId }, { accountCode: codes.CURRENT_BANK, creditMajor: '100', projectId },
      ],
    });

    const filter = { branchId, projectId };
    const chart = await withTenantTx(db, orgId, tx => tx.select().from(accounts));
    const bankAccountId = chart.find(a => a.code === codes.CURRENT_BANK)?.id;
    const flow = await report('project_cash_flow', { ...filter, bankAccountId, fromDate: today, includeOpening: true });

    expect(flow.rows).toMatchObject([{ opening: 501.23 }, { credit: 100, balance: 401.23 }]);
    expect(flow.totals).toMatchObject({ debit: 0, credit: 100 });
    expect((await report('project_listing')).rows).toMatchObject([{ project: 'Build', budget: 1000 }]);
    expect((await report('project_pnl', filter)).rows).toMatchObject([{ revenue: 501.23, expense: 100, netProfit: 401.23 }]);
    expect((await report('project_activity', { ...filter, nominalId: bankAccountId })).rows).toHaveLength(2);
    expect((await report('project_receipts', filter)).rows).toMatchObject([{ debit: 501.23 }]);
    expect((await report('project_payments', filter)).rows).toMatchObject([{ credit: 100 }]);
    expect((await report('project_cash_summary', filter)).rows).toMatchObject([{ net: 401.23 }]);
    expect((await report('project_cash_summary', { projectId: crypto.randomUUID() })).rows).toEqual([]);
    expect((await report('project_payments', { bankAccountId: crypto.randomUUID() })).rows).toEqual([]);
  });
});
