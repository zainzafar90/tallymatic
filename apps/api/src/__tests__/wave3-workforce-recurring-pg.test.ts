import { describe, expect, it } from 'vitest';
import { createDb } from '@tallymatic/db';
import { createApp } from '../app.js';
import { todayIsoDate } from '../infra/tenant-context.js';
import { getAccountingStatements } from '../modules/ledger/accounting.query.js';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { createBusinessUnit } from '../modules/masters/business-unit-masters.service.js';
import { createCustomer } from '../modules/masters/customer-masters.service.js';
import { createProduct } from '../modules/masters/product-masters.service.js';
import { createSupplier } from '../modules/masters/supplier-masters.service.js';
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

describe.skipIf(!process.env.RUN_PG_TESTS)('Wave 3 Slice 3.4 — Workforce Commissions/Targets & Recurring Templates', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('tracks salesperson targets, accrues & pays commissions, executes recurring templates at-most-once, and ties TB', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const tenant = await bootstrapTenantOrg(adminDb, { name: `WfRecCo ${suffix}`, slug: `wfr-${suffix}` });
    const ownerId = await ensureOrgOwnerUser(adminDb, tenant.org.id, `wfr-${suffix}@tallymatic.pk`);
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

    const [{ businessUnit }, { supplier }, { customer }] = await Promise.all([
      createBusinessUnit(appDb, { organizationId: tenant.org.id, code: 'SLS', name: 'Sales', colorHex: '#0F766E', priorityRank: 1, isDefault: true }),
      createSupplier(appDb, { organizationId: tenant.org.id, businessName: 'Dist', termDays: 30, defaultSupplierWarrantyDays: 90, isTaxFiler: true }),
      createCustomer(appDb, { organizationId: tenant.org.id, businessName: 'Buyer', termDays: 15, defaultDiscountPct: 0, isTaxFiler: true }),
    ]);
    const { product } = await createProduct(appDb, {
      organizationId: tenant.org.id,
      name: 'Smart Display',
      productType: 'stock',
      defaultBusinessUnitId: businessUnit.id,
      salePriceMajor: 20000,
      purchaseCostMajor: 10000,
      lowStockThreshold: 2,
      trackLots: true,
      trackSerials: false,
      trackShelfExpiry: false,
      warrantyCapPolicy: 'none',
      supplierWarrantyBufferDays: 0,
    });
    await postJson(app, '/api/purchases/bills', {
      supplierId: supplier.id,
      billDate: today,
      lines: [{ productId: product.id, qty: 10, unitCostMajor: 10000, taxRatePct: 0 }],
    });

    /* Create 5% salesperson and 100k target */
    const empRes = await postJson(app, '/api/workforce/employees', {
      code: 'EMP-BILAL',
      name: 'Bilal Sales',
      commissionEligible: true,
      commissionRatePct: 5,
    });
    expect(empRes.status).toBe(201);
    const { employee } = (await empRes.json()) as { employee: { id: string } };

    expect((await postJson(app, '/api/workforce/targets', {
      employeeId: employee.id,
      periodType: 'monthly',
      startDate: '2026-01-01',
      endDate: '2027-12-31',
      revenueTargetMajor: 100000,
      countTarget: 5,
    })).status).toBe(201);

    /* Post salesperson-tagged SI */
    expect((await postJson(app, '/api/sales/invoices', {
      customerId: customer.id,
      salespersonId: employee.id,
      invoiceDate: today,
      lines: [{ productId: product.id, qty: 2, unitPriceMajor: 20000, taxRatePct: 18 }],
    })).status).toBe(201);

    const accrRes = await postJson(app, '/api/workforce/commissions/accrue', {
      employeeId: employee.id,
      periodStart: '2026-01-01',
      periodEnd: '2027-12-31',
      accrualDate: today,
    });
    expect(accrRes.status).toBe(201);
    const { payout } = (await accrRes.json()) as { payout: { id: string; commission: number; salesBasis: number } };
    expect(payout.salesBasis).toBe(40000);
    expect(payout.commission).toBe(2000);

    /* Pay accrued commission -> EP voucher */
    const payRes = await postJson(app, `/api/workforce/commissions/${payout.id}/pay`, { paidDate: today });
    expect(payRes.status).toBe(200);
    expect((await postJson(app, `/api/workforce/commissions/${payout.id}/pay`, { paidDate: today })).status).toBe(409);

    /* Schedule monthly recurring EP template */
    const tplRes = await postJson(app, '/api/recurring/templates', {
      templateType: 'EP',
      name: 'Monthly Shop Rent',
      processAsDraft: false,
      pattern: 'monthly',
      intervalCount: 1,
      nextRunDate: '2026-10-01',
      remainingOccurrences: 2,
      payload: {
        memo: 'Auto Shop Rent',
        offsetAccountCode: NOMINAL_CODES.OFFICE_MAINTENANCE,
        bankAccountCode: NOMINAL_CODES.CURRENT_BANK,
        amountMajor: 15000,
      },
    });
    expect(tplRes.status).toBe(201);

    const dueRes = await postJson(app, '/api/recurring/run-due', { asOfDate: '2026-12-06' });
    expect(dueRes.status).toBe(200);
    expect(((await dueRes.json()) as { executedCount: number }).executedCount).toBe(2);

    /* Second sweep is idempotent */
    const dueRes2 = await postJson(app, '/api/recurring/run-due', { asOfDate: '2026-12-06' });
    expect(((await dueRes2.json()) as { executedCount: number }).executedCount).toBe(0);

    const stmts = await getAccountingStatements(appDb, tenant.org.id, 'accrual');
    expect(stmts.trialBalance.isBalanced).toBe(true);
  });
});
