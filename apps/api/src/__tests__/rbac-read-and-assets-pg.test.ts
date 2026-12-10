import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { accounts, createDb, fixedAssets, organizations, users, withTenantTx } from '@tezaccount/db';
import { getDefaultRolePermissions } from '@tezaccount/shared';
import { createApp } from '../app.js';
import type { AuthenticatedContext } from '../infra/tenant-context.js';
import { assertTenantInvariants } from './tenant-invariants.oracle.js';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tezaccount_admin@127.0.0.1:5435/tezaccount';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tezaccount_app:tezaccount_app_dev@127.0.0.1:5435/tezaccount';

function permMap(roleName: string): Record<string, string[]> {
  return Object.fromEntries(getDefaultRolePermissions(roleName).map((p) => [p.resourceKey, p.actions]));
}

function postJson(app: ReturnType<typeof createApp>, path: string, body: unknown, key?: string) {
  return app.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(key ? { 'Idempotency-Key': key } : {}) },
    body: JSON.stringify(body),
  });
}

describe.skipIf(!process.env.RUN_PG_TESTS)('RBAC read gates, cost-inference privacy, and fixed-asset timing (PG 17)', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('enforces persona GET boundaries, hides recoverable purchase totals, and validates depreciation timing', async () => {
    const sfx = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const tenant = await bootstrapTenantOrg(adminDb, { name: `RbacRead ${sfx}`, slug: `rbac-read-${sfx}` });
    const orgId = tenant.org.id;
    const ownerId = await ensureOrgOwnerUser(adminDb, orgId, `owner-${sfx}@test.local`);
    const [staffRow] = await adminDb.insert(users).values({ email: `staff-${sfx}@test.local`, name: 'Staff' }).returning({ id: users.id });
    const staffId = staffRow?.id ?? ownerId;

    let session: AuthenticatedContext = {
      organizationId: orgId, actorId: ownerId, actorRole: 'owner', canOverrideWarranty: true, isOrgAdmin: true,
    };
    const app = createApp({ db: appDb, adminDb, nodeEnv: 'test', resolveSession: async () => session });

    const buId = ((await (await postJson(app, '/api/masters/business-units', { code: 'OPS', name: 'Operations', priorityRank: 1 })).json()) as { businessUnit: { id: string } }).businessUnit.id;
    const supId = ((await (await postJson(app, '/api/masters/suppliers', { accountNumber: 'SUP-1', businessName: 'Optics Ltd', termDays: 30 })).json()) as { supplier: { id: string } }).supplier.id;
    const custId = ((await (await postJson(app, '/api/masters/customers', { accountNumber: 'CUS-1', businessName: 'Al-Noor', termDays: 30, portalEnabled: true })).json()) as { customer: { id: string } }).customer.id;
    const prodId = ((await (await postJson(app, '/api/masters/products', { code: 'SKU-1', name: 'Panel', productType: 'stock', defaultBusinessUnitId: buId, purchaseCostMajor: '5000', salePriceMajor: '7500' })).json()) as { product: { id: string } }).product.id;

    expect((await postJson(app, '/api/purchases/orders', {
      supplierId: supId, orderDate: '2026-01-10',
      lines: [{ productId: prodId, qty: 10, unitCostMajor: '5000.00' }],
    }, `po-${sfx}`)).status).toBe(201);

    expect((await postJson(app, '/api/purchases/bills', {
      supplierId: supId, billDate: '2026-01-12',
      lines: [{ productId: prodId, qty: 10, unitCostMajor: '5000.00', taxRatePct: 0 }],
    }, `vi-${sfx}`)).status).toBe(201);

    const invRes = await postJson(app, '/api/sales/invoices', {
      customerId: custId, invoiceDate: '2026-01-15',
      lines: [{ productId: prodId, qty: 2, unitPriceMajor: '7500.00', taxRatePct: 0 }],
    }, `si-${sfx}`);

    expect(invRes.status).toBe(201);
    const invId = ((await invRes.json()) as { invoiceId: string }).invoiceId;

    expect((await postJson(app, '/api/governance/approvals', {
      entityType: 'sales_invoice', entityId: invId, notes: 'Confidential discount request',
    })).status).toBe(201);

    const regRes = await postJson(app, '/api/fixed-assets', {
      assetCode: `FA-${sfx.slice(-5)}`, name: 'Precision Rig', acquisitionDate: '2026-01-01',
      costMajor: '120000.00', salvageMajor: '0.00', usefulLifeMonths: 12, depreciationMethod: 'slm',
      fundingAccountCode: NOMINAL_CODES.CURRENT_BANK, capitalizeInLedger: true,
    }, `fa-${sfx}`);

    expect(regRes.status).toBe(201);
    const assetId = ((await regRes.json()) as { asset: { id: string } }).asset.id;

    /* 1. Counter Cashier: blocked from Fixed Assets, Purchases, Governance; no Khata token or approvals */
    session = {
      organizationId: orgId, actorId: staffId, actorRole: 'clerk', canOverrideWarranty: false,
      isOrgAdmin: false, hideCostAndMargin: true, permissions: permMap('Counter Cashier'),
    };
    expect((await app.request('/api/fixed-assets/overview')).status).toBe(403);
    expect((await app.request('/api/purchases/overview')).status).toBe(403);
    expect((await app.request('/api/governance/overview')).status).toBe(403);

    const cashierInv = (await (await app.request(`/api/sales/invoices/${invId}/detail`)).json()) as {
      customer: { liveKhataToken: string }; fifoConsumptions: unknown[];
    };

    expect(cashierInv.customer.liveKhataToken).toBe('');
    expect(cashierInv.fifoConsumptions.length).toBe(0);
    const cashierTasks = (await (await app.request('/api/governance/tasks')).json()) as { approvals: unknown[] };

    expect(cashierTasks.approvals.length).toBe(0);

    /* 2. Store Manager: blocked from Sales financials, Governance, Fixed Assets, and bill-linked assets */
    session = {
      organizationId: orgId, actorId: staffId, actorRole: 'manager', canOverrideWarranty: false,
      isOrgAdmin: false, hideCostAndMargin: false, permissions: permMap('Store / Inventory Manager'),
    };
    expect((await app.request('/api/sales/invoices')).status).toBe(403);
    expect((await app.request(`/api/sales/invoices/${invId}/detail`)).status).toBe(403);
    expect((await app.request(`/api/sales/invoices/${invId}/pdf`)).status).toBe(403);
    expect((await app.request('/api/sales/receipts')).status).toBe(403);
    expect((await app.request(`/api/sales/customers/${custId}/statement`)).status).toBe(403);
    expect((await app.request('/api/governance/overview')).status).toBe(403);
    expect((await app.request('/api/fixed-assets/overview')).status).toBe(403);

    const storePipeline = (await (await app.request('/api/sales/pipeline')).json()) as { invoices: unknown[]; quotes: unknown[] };

    expect(storePipeline.invoices.length).toBe(0);
    expect(storePipeline.quotes.length).toBe(0);

    const storeAssetBill = await postJson(app, '/api/purchases/bills', {
      supplierId: supId, billDate: '2026-01-20', lines: [],
      expenseLines: [{
        accountCode: NOMINAL_CODES.FIXED_ASSETS_EQUIPMENT, lineRole: 'fixed_asset', businessUnitId: buId, description: 'Rack',
        amountMajor: '50000', assetMeta: { assetCode: `SR-${sfx.slice(-4)}`, category: 'Equipment', usefulLifeMonths: 24, depreciationMethod: 'slm', depreciationStartPolicy: 'full_month' },
      }],
    }, `sba-${sfx}`);

    expect(storeAssetBill.status).toBe(403);

    /* 3. Viewer / Auditor: zero recoverable PO/bill totals, allowed read-only tasks, blocked writes */
    session = {
      organizationId: orgId, actorId: staffId, actorRole: 'viewer', canOverrideWarranty: false,
      isOrgAdmin: false, hideCostAndMargin: true, permissions: permMap('Viewer / Auditor'),
    };
    const audPurch = (await (await app.request('/api/purchases/overview')).json()) as {
      hideCostAndMargin: boolean;
      summary: { totalPayables: number; totalPaid: number };
      purchaseOrders: Array<{ total: number; totalMinor: string; lines: Array<{ unitCost: number }> }>;
      bills: Array<{ total: number; balanceDue: number }>;
    };

    expect(audPurch.hideCostAndMargin).toBe(true);
    expect(audPurch.summary.totalPayables).toBe(0);
    expect(audPurch.purchaseOrders[0]?.total).toBe(0);
    expect(audPurch.purchaseOrders[0]?.totalMinor).toBe('0');
    expect(audPurch.purchaseOrders[0]?.lines[0]?.unitCost).toBe(0);
    expect(audPurch.bills[0]?.total).toBe(0);
    expect((await app.request('/api/governance/tasks')).status).toBe(200);
    expect((await postJson(app, '/api/fixed-assets/depreciation/run', { periodYm: '2026-03', runDate: '2026-03-31' })).status).toBe(403);

    /* 4. Depreciation future-period block, chronological order enforcement, and hidden-cost writer guard */
    session = {
      organizationId: orgId, actorId: staffId, actorRole: 'manager', canOverrideWarranty: false,
      isOrgAdmin: false, hideCostAndMargin: true, permissions: permMap('Accountant'),
    };
    expect((await postJson(app, '/api/fixed-assets/depreciation/run', { periodYm: '2026-03', runDate: '2026-03-31' })).status).toBe(403);

    session = { organizationId: orgId, actorId: ownerId, actorRole: 'owner', canOverrideWarranty: true, isOrgAdmin: true };
    const futureRes = await postJson(app, '/api/fixed-assets/depreciation/run', { periodYm: '2026-05', runDate: '2026-03-31' });

    expect(futureRes.status).toBe(400);
    expect(await futureRes.text()).toContain('FUTURE_DEPRECIATION_PERIOD');

    const marchRes = await postJson(app, '/api/fixed-assets/depreciation/run', { periodYm: '2026-03', runDate: '2026-03-31', fixedAssetId: assetId });

    expect(marchRes.status).toBe(201);

    const outOfOrder = await postJson(app, '/api/fixed-assets/depreciation/run', { periodYm: '2026-02', runDate: '2026-03-31', fixedAssetId: assetId });

    expect(outOfOrder.status).toBe(409);
    expect(await outOfOrder.text()).toContain('DEPRECIATION_OUT_OF_ORDER');

    await assertTenantInvariants(appDb, orgId);
  });

  it('scales zero-decimal (JPY) fixed assets consistently across registration, depreciation, and disposal', async () => {
    const sfx = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const tenant = await bootstrapTenantOrg(adminDb, { name: `JpyAssets ${sfx}`, slug: `jpy-fa-${sfx}` });
    const orgId = tenant.org.id;
    const ownerId = await ensureOrgOwnerUser(adminDb, orgId, `jpy-${sfx}@test.local`);

    await adminDb.update(organizations).set({ baseCurrency: 'JPY' }).where(eq(organizations.id, orgId));
    await withTenantTx(adminDb, orgId, (tx) => tx.update(accounts).set({ currencyCode: 'JPY' }).where(eq(accounts.organizationId, orgId)));
    const app = createApp({
      db: appDb, adminDb, nodeEnv: 'test',
      resolveSession: async () => ({ organizationId: orgId, actorId: ownerId, actorRole: 'owner', canOverrideWarranty: true, isOrgAdmin: true }),
    });

    const reg = await postJson(app, '/api/fixed-assets', {
      assetCode: 'JPY-01', name: 'Tokyo Printer', acquisitionDate: '2026-01-01',
      costMajor: '120000', salvageMajor: '0', usefulLifeMonths: 12, depreciationMethod: 'slm',
      fundingAccountCode: NOMINAL_CODES.CURRENT_BANK, capitalizeInLedger: true,
    }, `jpy-reg-${sfx}`);

    expect(reg.status, await reg.clone().text()).toBe(201);
    const regBody = (await reg.json()) as { asset: { id: string; cost: number } };

    expect(regBody.asset.cost).toBe(120000);
    const [row] = await withTenantTx(appDb, orgId, (tx) => tx.select().from(fixedAssets).where(eq(fixedAssets.id, regBody.asset.id)));

    expect(row?.costMinor).toBe(120_000n);

    const dep = (await (await postJson(app, '/api/fixed-assets/depreciation/run', { periodYm: '2026-01', runDate: '2026-01-31' })).json()) as {
      runs: Array<{ depreciation: number; nbvAfter: number }>;
    };

    expect(dep.runs[0]?.depreciation).toBe(10000);
    expect(dep.runs[0]?.nbvAfter).toBe(110000);

    const disp = (await (await postJson(app, `/api/fixed-assets/${regBody.asset.id}/dispose`, { disposalDate: '2026-02-01', proceedsMajor: '115000' })).json()) as {
      asset: { gainLoss: number; netBookValue: number };
    };

    expect(disp.asset.netBookValue).toBe(110000);
    expect(disp.asset.gainLoss).toBe(5000);
    await assertTenantInvariants(appDb, orgId);
  });
});
