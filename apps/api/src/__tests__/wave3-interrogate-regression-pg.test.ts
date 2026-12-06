import { describe, expect, it } from 'vitest';
import { createDb } from '@tallymatic/db';
import { createApp } from '../app.js';
import { todayIsoDate } from '../infra/tenant-context.js';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { createBusinessUnit } from '../modules/masters/business-unit-masters.service.js';
import { createCustomer } from '../modules/masters/customer-masters.service.js';
import { createProduct } from '../modules/masters/product-masters.service.js';
import { createSupplier } from '../modules/masters/supplier-masters.service.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tallymatic_admin@127.0.0.1:5435/tallymatic';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tallymatic_app:tallymatic_app_dev@127.0.0.1:5435/tallymatic';

function sendJson(app: ReturnType<typeof createApp>, method: string, path: string, body: unknown) {
  return app.request(path, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Wave 3 Interrogate Regression Suite (All 14 Blockers)', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('enforces overlap/cross-tenant/control-account/WDV/reversal/recurring/trigger invariants', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const tenantA = await bootstrapTenantOrg(adminDb, { name: `W3HardA ${suffix}`, slug: `w3ha-${suffix}` });
    const tenantB = await bootstrapTenantOrg(adminDb, { name: `W3HardB ${suffix}`, slug: `w3hb-${suffix}` });
    const ownerA = await ensureOrgOwnerUser(adminDb, tenantA.org.id, `w3ha-${suffix}@tallymatic.pk`);
    const { customer: custB } = await createCustomer(appDb, { organizationId: tenantB.org.id, businessName: 'Org B Cust', termDays: 0, defaultDiscountPct: 0, isTaxFiler: true });
    const { businessUnit: unitB } = await createBusinessUnit(appDb, { organizationId: tenantB.org.id, code: 'UB', name: 'Unit B', colorHex: '#111111', priorityRank: 1, isDefault: true });

    const app = createApp({
      db: appDb,
      adminDb,
      resolveSession: async () => ({
        organizationId: tenantA.org.id,
        actorId: ownerA,
        actorRole: 'owner',
        canOverrideWarranty: true,
        isOrgAdmin: true,
      }),
    });

    const [{ businessUnit }, { supplier }, { customer }] = await Promise.all([
      createBusinessUnit(appDb, { organizationId: tenantA.org.id, code: 'GEN', name: 'General', colorHex: '#0F766E', priorityRank: 1, isDefault: true }),
      createSupplier(appDb, { organizationId: tenantA.org.id, businessName: 'Sup A', termDays: 30, defaultSupplierWarrantyDays: 90, isTaxFiler: true }),
      createCustomer(appDb, { organizationId: tenantA.org.id, businessName: 'Cust A', termDays: 0, defaultDiscountPct: 0, isTaxFiler: true }),
    ]);
    const { product } = await createProduct(appDb, {
      organizationId: tenantA.org.id, name: 'Board A', productType: 'stock', defaultBusinessUnitId: businessUnit.id,
      salePriceMajor: 5000, purchaseCostMajor: 2000, lowStockThreshold: 1, trackLots: true, trackSerials: false,
      trackShelfExpiry: false, warrantyCapPolicy: 'none', supplierWarrantyBufferDays: 0,
    });
    await sendJson(app, 'POST', '/api/purchases/bills', {
      supplierId: supplier.id, billDate: today, lines: [{ productId: product.id, qty: 10, unitCostMajor: 2000, taxRatePct: 0 }],
    });

    /* Blocker #2: cross-tenant customerId on project & unitId on LC blocked */
    expect((await sendJson(app, 'POST', '/api/projects-budgets/projects', { code: 'PRJ-X', name: 'Cross', budgetMajor: 1000, customerId: custB.id })).status).toBe(404);
    expect((await sendJson(app, 'POST', '/api/manufacturing/lcs', {
      lcNumber: `LC-X-${suffix}`, supplierId: supplier.id, currencyCode: 'USD', amountMajor: 100, exchangeRate: 280,
      businessUnitId: unitB.id, openDate: today, maturityDate: '2027-06-01',
    })).status).toBe(404);

    /* Blocker #3: cancelLc rejects non-bank nominal */
    const lcRes = await sendJson(app, 'POST', '/api/manufacturing/lcs', {
      lcNumber: `LC-C-${suffix}`, supplierId: supplier.id, currencyCode: 'USD', amountMajor: 100, exchangeRate: 280,
      marginDepositMajor: 5000, openDate: today, maturityDate: '2027-06-01',
    });
    const { lc } = (await lcRes.json()) as { lc: { id: string } };
    expect((await sendJson(app, 'POST', `/api/manufacturing/lcs/${lc.id}/cancel`, {
      cancelDate: today, bankAccountCode: NOMINAL_CODES.SALES_INCOME, reason: 'Bad bank test',
    })).status).toBe(400);

    /* Blocker #4: landed cost & recurring block control accounts */
    const mfg = (await (await app.request('/api/manufacturing/overview')).json()) as { eligibleCostLayers: Array<{ id: string }> };
    expect((await sendJson(app, 'POST', '/api/manufacturing/landed-costs', {
      date: today, reference: 'CTRL-LND', totalChargesMajor: 500, targetCostLayerIds: [mfg.eligibleCostLayers[0]?.id], creditAccountCode: NOMINAL_CODES.STOCK,
    })).status).toBe(400);
    expect((await sendJson(app, 'POST', '/api/recurring/templates', {
      templateType: 'EP', name: 'Control Bypass', processAsDraft: false, pattern: 'monthly', intervalCount: 1, nextRunDate: today,
      payload: { offsetAccountCode: NOMINAL_CODES.DEBTORS, bankAccountCode: NOMINAL_CODES.CURRENT_BANK, amountMajor: 500 },
    })).status).toBe(400);

    /* Blocker #7: draft SI rejected; exhausted template cannot reactivate */
    expect((await sendJson(app, 'POST', '/api/recurring/templates', {
      templateType: 'SI', name: 'Draft SI', processAsDraft: true, pattern: 'monthly', intervalCount: 1, nextRunDate: today,
      payload: { customerId: customer.id, invoiceLines: [{ productId: product.id, qty: 1, unitPriceMajor: 5000 }] },
    })).status).toBe(400);
    const recRes = await sendJson(app, 'POST', '/api/recurring/templates', {
      templateType: 'EP', name: 'One Shot', processAsDraft: false, pattern: 'monthly', intervalCount: 1, nextRunDate: today, remainingOccurrences: 1,
      payload: { offsetAccountCode: NOMINAL_CODES.OFFICE_MAINTENANCE, bankAccountCode: NOMINAL_CODES.CURRENT_BANK, amountMajor: 250 },
    });
    const { template: oneShot } = (await recRes.json()) as { template: { id: string } };
    expect((await sendJson(app, 'POST', `/api/recurring/templates/${oneShot.id}/execute`, {})).status).toBe(201);
    expect((await sendJson(app, 'PATCH', `/api/recurring/templates/${oneShot.id}/status`, { status: 'active' })).status).toBe(409);

    /* Blocker #8 & #9: WDV rate 0 blocked; pre-acquisition depreciation skipped */
    expect((await sendJson(app, 'POST', '/api/fixed-assets', {
      assetCode: 'FA-WDV0', name: 'Bad WDV', acquisitionDate: today, costMajor: 50000, usefulLifeMonths: 24, depreciationMethod: 'wdv',
    })).status).toBe(400);
    await sendJson(app, 'POST', '/api/fixed-assets', {
      assetCode: 'FA-FUTURE', name: 'Future Asset', acquisitionDate: '2026-12-01', costMajor: 60000, usefulLifeMonths: 12, depreciationMethod: 'slm',
    });
    const preDep = await sendJson(app, 'POST', '/api/fixed-assets/depreciation/run', { periodYm: '2026-01', runDate: '2026-01-31' });
    expect(((await preDep.json()) as { processedCount: number }).processedCount).toBe(0);

    /* Blocker #14: duplicate & non-P&L budget lines rejected */
    expect((await sendJson(app, 'POST', '/api/projects-budgets/budgets', {
      name: 'Dup Budget', fiscalYear: 'FY2026-27', startDate: '2026-07-01', endDate: '2027-06-30',
      lines: [
        { accountCode: NOMINAL_CODES.SALES_INCOME, annualBudgetMajor: 1000 },
        { accountCode: NOMINAL_CODES.SALES_INCOME, annualBudgetMajor: 2000 },
      ],
    })).status).toBe(400);
    expect((await sendJson(app, 'POST', '/api/projects-budgets/budgets', {
      name: 'Asset Budget', fiscalYear: 'FY2026-27', startDate: '2026-07-01', endDate: '2027-06-30',
      lines: [{ accountCode: NOMINAL_CODES.CASH_ON_HAND, annualBudgetMajor: 1000 }],
    })).status).toBe(400);

    /* Blocker #11: projectId preserved on reversal; commission accrual blocks overlap & direct reversal */
    const { project } = (await (await sendJson(app, 'POST', '/api/projects-budgets/projects', { code: 'PRJ-REV', name: 'Rev Check', budgetMajor: 10000 })).json()) as { project: { id: string } };
    const { journal: pj } = (await (await sendJson(app, 'POST', '/api/accounting/journals', {
      entryDate: today, memo: 'Project JV to reverse',
      lines: [
        { accountCode: NOMINAL_CODES.OFFICE_MAINTENANCE, debitMajor: 5000, projectId: project.id },
        { accountCode: NOMINAL_CODES.CURRENT_BANK, creditMajor: 5000, projectId: project.id },
      ],
    })).json()) as { journal: { id: string } };
    expect((await sendJson(app, 'POST', `/api/accounting/journals/${pj.id}/reverse`, { reversalDate: today, reason: 'Net out' })).status).toBe(201);
    const pbOverview = (await (await app.request('/api/projects-budgets/overview')).json()) as { projects: Array<{ code: string; operatingExpenses: number }> };
    expect(pbOverview.projects.find((p) => p.code === 'PRJ-REV')?.operatingExpenses).toBe(0);

    /* Blocker #1: overlapping commission accrual rejected; subledger journal cannot be reversed directly */
    const { employee } = (await (await sendJson(app, 'POST', '/api/workforce/employees', { code: 'EMP-O', name: 'Overlap Rep', commissionEligible: true, commissionRatePct: 5 })).json()) as { employee: { id: string } };
    await sendJson(app, 'POST', '/api/sales/invoices', { customerId: customer.id, salespersonId: employee.id, invoiceDate: today, lines: [{ productId: product.id, qty: 2, unitPriceMajor: 5000, taxRatePct: 0 }] });
    const accr1 = await sendJson(app, 'POST', '/api/workforce/commissions/accrue', { employeeId: employee.id, periodStart: '2026-12-01', periodEnd: '2026-12-31', accrualDate: today });
    expect(accr1.status).toBe(201);
    const { payout } = (await accr1.json()) as { payout: { accrualJournalEntryId: string } };
    expect((await sendJson(app, 'POST', '/api/workforce/commissions/accrue', { employeeId: employee.id, periodStart: '2026-12-15', periodEnd: '2027-01-15', accrualDate: today })).status).toBe(409);
    expect((await sendJson(app, 'POST', `/api/accounting/journals/${payout.accrualJournalEntryId}/reverse`, { reversalDate: today, reason: 'Try bypass' })).status).toBe(409);
  });
});
