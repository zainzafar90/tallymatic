import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { branches, createDb, journalEntries, warehouses, withTenantTx } from '@tallymatic/db';
import { createApp } from '../app.js';
import { runWithRequestBranch } from '../infra/request-branch.js';
import { resolveTenantDefaultsTx, todayIsoDate } from '../infra/tenant-context.js';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { createBusinessUnit } from '../modules/masters/business-unit-masters.service.js';
import { createCustomer } from '../modules/masters/customer-masters.service.js';
import { createProduct } from '../modules/masters/product-masters.service.js';
import { createSupplier } from '../modules/masters/supplier-masters.service.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tallymatic_admin@127.0.0.1:5435/tallymatic';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tallymatic_app:tallymatic_app_dev@127.0.0.1:5435/tallymatic';

type App = ReturnType<typeof createApp>;

interface SessionOverride {
  actorRole?: 'owner' | 'manager';
  isOrgAdmin?: boolean;
  hideCostAndMargin?: boolean;
  permissions?: Record<string, string[]>;
}

async function makeTenant(sfx: string) {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);
  const { org } = await bootstrapTenantOrg(adminDb, { name: `Fx ${sfx}`, slug: `fx-${sfx}` });
  const ownerId = await ensureOrgOwnerUser(adminDb, org.id, `fx-${sfx}@tallymatic.pk`);
  const appFor = (session: SessionOverride) =>
    createApp({
      db: appDb,
      adminDb,
      resolveSession: async () => ({
        organizationId: org.id, actorId: ownerId, actorRole: 'owner', canOverrideWarranty: true, isOrgAdmin: true, ...session,
      }),
    });

  return { adminDb, appDb, org, app: appFor({}), appFor };
}

function send(app: App, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  return app.request(path, {
    method,
    headers: { 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function createBranch(app: App, code: string) {
  const res = await send(app, 'POST', '/api/organization/branches', { code, name: `Shop ${code}`, isDefault: false });

  expect(res.status).toBe(201);

  return ((await res.json()) as { branch: { id: string } }).branch.id;
}

const sfxNow = () => `${Date.now()}-${Math.floor(Math.random() * 10000)}`;

function voucher(app: App, body: Record<string, string>, key: string, branch?: string) {
  return send(app, 'POST', '/api/banking/vouchers', {
    voucherDate: todayIsoDate(), bankAccountCode: NOMINAL_CODES.CASH_ON_HAND, ...body,
  }, { 'Idempotency-Key': key, ...(branch ? { 'x-branch-id': branch } : {}) });
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Branch context fixes', () => {
  it('never falls back to Main warehouses for a non-default branch', async () => {
    const { adminDb, appDb, app, org } = await makeTenant(`w${sfxNow()}`);
    const branch2 = await createBranch(app, 'SHOP2');
    const resolve = (branchId?: string) =>
      runWithRequestBranch(branchId, () => withTenantTx(appDb, org.id, (tx) => resolveTenantDefaultsTx(tx, org.id)));
    const own = await adminDb.select().from(warehouses).where(eq(warehouses.branchId, branch2));
    const ownStandard = own.find((w) => w.warehouseType === 'standard');
    const [main] = await adminDb.select().from(branches).where(and(eq(branches.organizationId, org.id), eq(branches.isDefault, true)));
    const mainDefaults = await resolve();

    expect((await resolve(branch2)).mainWarehouseId).toBe(ownStandard?.id);
    expect((await resolve(main?.id)).mainWarehouseId).toBe(mainDefaults.mainWarehouseId);

    for (const type of ['quarantine_claim', 'standard'] as const) {
      const target = own.find((w) => w.warehouseType === type);

      await adminDb.update(warehouses).set({ status: 'inactive' }).where(eq(warehouses.id, target?.id ?? ''));
      await expect(resolve(branch2)).rejects.toMatchObject({ code: 'BRANCH_STOCK_MISSING', statusCode: 400 });
      await adminDb.update(warehouses).set({ status: 'active' }).where(eq(warehouses.id, target?.id ?? ''));
    }

    expect((await resolve()).branchId).toBe(mainDefaults.branchId);
  });

  it('stamps the POS invoice and receipt with the warehouse branch and binds idempotency to the branch', async () => {
    const sfx = sfxNow();
    const { adminDb, appDb, app, org } = await makeTenant(`p${sfx}`);
    const branch2 = await createBranch(app, 'SHOP2');
    const branch3 = await createBranch(app, 'SHOP3');
    const today = todayIsoDate();
    const [{ businessUnit }, { supplier }, { customer }] = await Promise.all([
      createBusinessUnit(appDb, { organizationId: org.id, code: 'POS', name: 'Counter', colorHex: '#0F766E', priorityRank: 1, isDefault: true }),
      createSupplier(appDb, { organizationId: org.id, businessName: 'Hub', termDays: 30, defaultSupplierWarrantyDays: 90, isTaxFiler: true }),
      createCustomer(appDb, { organizationId: org.id, businessName: 'Walk-in Cash Counter', termDays: 0, defaultDiscountPct: 0, isTaxFiler: false }),
    ]);
    const { product } = await createProduct(appDb, {
      organizationId: org.id, name: 'Cable', productType: 'stock', defaultBusinessUnitId: businessUnit.id,
      salePriceMajor: 750, purchaseCostMajor: 350, lowStockThreshold: 5, trackLots: true, trackSerials: false,
      trackShelfExpiry: false, warrantyCapPolicy: 'capped_by_supplier', supplierWarrantyBufferDays: 0,
    });
    const bill = await send(app, 'POST', '/api/purchases/bills', {
      supplierId: supplier.id, billDate: today, lines: [{ productId: product.id, qty: 10, unitCostMajor: 350, taxRatePct: 0 }],
    }, { 'x-branch-id': branch2 });

    expect(bill.status).toBe(201);

    const [wh] = await adminDb.select().from(warehouses)
      .where(and(eq(warehouses.branchId, branch2), eq(warehouses.warehouseType, 'standard')));
    const sale = await send(app, 'POST', '/api/pos/checkout', {
      customerId: customer.id, saleDate: today, paymentMode: 'cash', bankAccountCode: NOMINAL_CODES.CASH_ON_HAND,
      clientOfflineId: `pos-${sfx}`, warehouseId: wh?.id, lines: [{ productId: product.id, qty: 2, unitPriceMajor: '750', taxRatePct: 0 }],
    });

    expect(sale.status).toBe(201);

    const entries = await adminDb.select().from(journalEntries).where(eq(journalEntries.organizationId, org.id));

    expect(entries.some((e) => e.voucherType === 'SR')).toBe(true);
    expect(entries.length).toBeGreaterThanOrEqual(3);
    expect(new Set(entries.map((e) => e.branchId))).toEqual(new Set([branch2]));

    const ep = { docType: 'EP', offsetAccountCode: NOMINAL_CODES.TEA_REFRESHMENTS, memo: 'Tea', amountMajor: '5' };

    expect((await voucher(app, ep, `idem-${sfx}`, branch2)).status).toBe(201);

    const other = await voucher(app, ep, `idem-${sfx}`, branch3);

    expect(other.status).toBe(409);
    expect(((await other.json()) as { code?: string }).code).toBe('IDEMPOTENCY_PAYLOAD_MISMATCH');
    expect((await voucher(app, ep, `idem-${sfx}`, branch2)).status).toBe(201);

    const tea = await adminDb.select().from(journalEntries)
      .where(and(eq(journalEntries.organizationId, org.id), eq(journalEntries.memo, 'Tea')));

    expect(tea).toHaveLength(1);
  });

  it('scopes every dashboard figure to the branch, including with cost hidden', async () => {
    const sfx = sfxNow();
    const { app, appFor } = await makeTenant(`d${sfx}`);
    const branch2 = await createBranch(app, 'SHOP2');
    const branch3 = await createBranch(app, 'SHOP3');

    expect((await send(app, 'POST', '/api/masters/business-units', { code: 'PNL', name: 'Panels', priorityRank: 1 })).status).toBe(201);

    const er = (amountMajor: string) => ({ docType: 'ER', offsetAccountCode: NOMINAL_CODES.SALES_INCOME, amountMajor, memo: 'Sales' });

    expect((await voucher(app, er('900'), `m-${sfx}`)).status).toBe(201);
    expect((await voucher(app, er('200'), `b-${sfx}`, branch2)).status).toBe(201);

    const masked = appFor({ actorRole: 'manager', isOrgAdmin: false, hideCostAndMargin: true, permissions: { bank_accounts: ['view'] } });
    const overview = async (client: App, branchId?: string) => {
      const res = await send(client, 'GET', `/api/dashboard/overview?period=all${branchId ? `&branchId=${branchId}` : ''}`);

      expect(res.status).toBe(200);

      return (await res.json()) as {
        branchScoped: boolean;
        kpis: Record<string, number | null>;
        topCustomers: unknown[];
        unitSummary: unknown[];
      };
    };
    const all = await overview(app);
    const empty = await overview(app, branch3);
    const second = await overview(app, branch2);

    expect(all.kpis.revenue).toBe(1100);
    expect(all.branchScoped).toBe(false);
    expect(all.unitSummary).toHaveLength(1);
    expect(empty).toMatchObject({ branchScoped: true, kpis: { revenue: 0, netProfit: 0, todaySalesAmount: 0, cashInHand: 0 } });
    expect(empty.kpis).toMatchObject({ receivablesOpen: null, payablesOpenBills: null, pendingPdcr: null, openClaimsCount: null });
    expect(empty.topCustomers).toEqual([]);
    expect(empty.unitSummary).toEqual([]);
    expect(second.kpis).toMatchObject({ revenue: 200, cashInHand: 200 });

    expect((await overview(masked)).kpis.cashInHand).toBe(1100);
    expect((await overview(masked, branch2)).kpis).toMatchObject({ cashInHand: 200, revenue: 200, netProfit: null });
    expect((await overview(masked, branch3)).kpis).toMatchObject({ cashInHand: 0, revenue: 0 });
  });
});
