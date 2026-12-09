import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { branches, createDb, journalEntries, journalLines, stockLots, warehouses } from '@tallymatic/db';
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

type App = ReturnType<typeof createApp>;

async function makeTenant(sfx: string) {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);
  const { org } = await bootstrapTenantOrg(adminDb, { name: `Br ${sfx}`, slug: `br-${sfx}` });
  const ownerId = await ensureOrgOwnerUser(adminDb, org.id, `br-${sfx}@tallymatic.pk`);
  const app = createApp({
    db: appDb,
    adminDb,
    resolveSession: async () => ({
      organizationId: org.id, actorId: ownerId, actorRole: 'owner', canOverrideWarranty: true, isOrgAdmin: true,
    }),
  });

  return { adminDb, appDb, org, app };
}

function send(app: App, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  return app.request(path, {
    method,
    headers: { 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function createBranch(app: App, code: string, name: string) {
  const res = await send(app, 'POST', '/api/organization/branches', { code, name, isDefault: false });
  const body = (await res.json()) as { branch: { id: string } };

  expect(res.status).toBe(201);

  return body.branch.id;
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Branch request context', () => {
  it('creates linked warehouses, stamps vouchers, filters reports and rejects bad branches', async () => {
    const sfx = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const { adminDb, app, org } = await makeTenant(sfx);
    const other = await makeTenant(`o${sfx}`);
    const branch2 = await createBranch(app, 'SHOP2', 'Shop Two');
    const foreign = await createBranch(other.app, 'SHOPX', 'Foreign');
    const [defaultBranch] = await adminDb.select().from(branches).where(eq(branches.organizationId, org.id));
    const orgBranches = await adminDb.select().from(branches).where(eq(branches.organizationId, org.id));
    const mainBranch = orgBranches.find((b) => b.isDefault) ?? defaultBranch;
    const b2Whs = await adminDb.select().from(warehouses).where(eq(warehouses.branchId, branch2));
    const b2Row = orgBranches.find((b) => b.id === branch2);

    expect(b2Whs.map((w) => [w.name, w.warehouseType]).sort()).toEqual([
      ['Shop Two Claim Stock', 'quarantine_claim'],
      ['Shop Two Stock', 'standard'],
    ]);
    expect(b2Row?.posDefaultsJson?.defaultWarehouseId).toBe(b2Whs.find((w) => w.warehouseType === 'standard')?.id);

    const today = todayIsoDate();
    const base = { voucherDate: today, bankAccountCode: NOMINAL_CODES.CASH_ON_HAND };
    const post = (body: Record<string, string>, key: string, branch?: string) =>
      send(app, 'POST', '/api/banking/vouchers', { ...base, ...body }, {
        'Idempotency-Key': key,
        ...(branch ? { 'x-branch-id': branch } : {}),
      });
    const ep = { docType: 'EP', offsetAccountCode: NOMINAL_CODES.TEA_REFRESHMENTS, memo: 'Tea' };

    expect((await post({ docType: 'ER', offsetAccountCode: NOMINAL_CODES.SALES_INCOME, amountMajor: '900', memo: 'Float' }, `er-${sfx}`)).status).toBe(201);
    expect((await post({ ...ep, amountMajor: '70' }, `ep2-${sfx}`, branch2)).status).toBe(201);
    expect((await post({ ...ep, amountMajor: '30' }, `ep1-${sfx}`)).status).toBe(201);

    const entries = await adminDb.select().from(journalEntries).where(eq(journalEntries.organizationId, org.id));
    const lines = await adminDb.select().from(journalLines).where(eq(journalLines.organizationId, org.id));
    const teaEntries = entries.filter((e) => e.memo === 'Tea');
    const b2Entry = teaEntries.find((e) => e.branchId === branch2);

    expect(teaEntries).toHaveLength(2);
    expect(new Set(teaEntries.map((e) => e.voucherNo.replace(/\d+$/, ''))).size).toBe(2);
    expect(teaEntries.find((e) => e.branchId === mainBranch?.id)).toBeDefined();
    expect(lines.filter((l) => l.journalEntryId === b2Entry?.id).every((l) => l.branchId === branch2)).toBe(true);

    expect((await post({ ...ep, amountMajor: '1' }, `bad1-${sfx}`, foreign)).status).toBe(400);
    expect((await post({ ...ep, amountMajor: '1' }, `bad2-${sfx}`, crypto.randomUUID())).status).toBe(400);
    expect((await post({ ...ep, amountMajor: '1' }, `bad3-${sfx}`, 'not-a-uuid')).status).toBe(400);

    const bad = await post({ ...ep, amountMajor: '1' }, `bad4-${sfx}`, foreign);

    expect(((await bad.json()) as { code?: string }).code).toBe('INVALID_BRANCH');

    const pnl = async (branchId?: string) => {
      const res = await send(app, 'POST', '/api/reports/run', {
        engineId: 'financial_statements', presetName: 'Profit & Loss Account', basis: 'accrual', branchId,
      });

      expect(res.status).toBe(200);

      return ((await res.json()) as { report: { rows: Array<{ code: string; amount: number }> } }).report;
    };
    const teaAmount = (r: { rows: Array<{ code: string; amount: number }> }) =>
      r.rows.find((x) => x.code === NOMINAL_CODES.TEA_REFRESHMENTS)?.amount;

    expect(teaAmount(await pnl(branch2))).toBe(70);
    expect(teaAmount(await pnl())).toBe(100);

    const badReport = await send(app, 'POST', '/api/reports/run', {
      engineId: 'financial_statements', presetName: 'Profit & Loss Account', basis: 'accrual', branchId: foreign,
    });

    expect(badReport.status).toBe(400);

    const bs = await send(app, 'POST', '/api/reports/run', {
      engineId: 'financial_statements', presetName: 'Balance Sheet', basis: 'accrual', branchId: branch2,
    });

    expect(bs.status).toBe(400);
    expect(((await bs.json()) as { code?: string }).code).toBe('BRANCH_FILTER_UNSUPPORTED');
  });

  it('keeps master codes unique across branches', async () => {
    const sfx = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const { app } = await makeTenant(`m${sfx}`);
    const branch2 = await createBranch(app, 'SHOP2', 'Shop Two');
    const make = (name: string, headers: Record<string, string> = {}) =>
      send(app, 'POST', '/api/masters/customers', { businessName: name, termDays: 0, defaultDiscountPct: 0, isTaxFiler: false }, headers);

    expect((await make('First Customer')).status).toBe(201);
    expect((await make('Second Customer', { 'x-branch-id': branch2 })).status).toBe(201);
  });

  it('draws stock from the request branch warehouse', async () => {
    const sfx = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const { adminDb, appDb, app, org } = await makeTenant(`s${sfx}`);
    const branch2 = await createBranch(app, 'SHOP2', 'Shop Two');
    const h = { 'x-branch-id': branch2 };
    const today = todayIsoDate();
    const [{ businessUnit }, { supplier }, { customer }] = await Promise.all([
      createBusinessUnit(appDb, { organizationId: org.id, code: 'POS', name: 'Counter', colorHex: '#0F766E', priorityRank: 1, isDefault: true }),
      createSupplier(appDb, { organizationId: org.id, businessName: 'Wholesale Hub', termDays: 30, defaultSupplierWarrantyDays: 90, isTaxFiler: true }),
      createCustomer(appDb, { organizationId: org.id, businessName: 'Walk-in Cash Counter', termDays: 0, defaultDiscountPct: 0, isTaxFiler: false }),
    ]);
    const { product } = await createProduct(appDb, {
      organizationId: org.id, name: 'USB-C Cable 2m', productType: 'stock', defaultBusinessUnitId: businessUnit.id,
      salePriceMajor: 750, purchaseCostMajor: 350, lowStockThreshold: 5, trackLots: true, trackSerials: false,
      trackShelfExpiry: false, warrantyCapPolicy: 'capped_by_supplier', supplierWarrantyBufferDays: 0,
    });
    const bill = await send(app, 'POST', '/api/purchases/bills', {
      supplierId: supplier.id, billDate: today,
      lines: [{ productId: product.id, qty: 10, unitCostMajor: 350, taxRatePct: 0 }],
    }, h);

    expect(bill.status).toBe(201);

    const sale = await send(app, 'POST', '/api/pos/checkout', {
      customerId: customer.id, saleDate: today, paymentMode: 'cash', bankAccountCode: NOMINAL_CODES.CASH_ON_HAND,
      clientOfflineId: `pos-${sfx}`, lines: [{ productId: product.id, qty: 3, unitPriceMajor: 750, taxRatePct: 0 }],
    }, h);

    expect(sale.status).toBe(201);

    const [stockWh] = await adminDb.select().from(warehouses).where(eq(warehouses.branchId, branch2));
    const lots = await adminDb.select().from(stockLots).where(eq(stockLots.organizationId, org.id));
    const allB2 = (await adminDb.select().from(warehouses).where(eq(warehouses.branchId, branch2))).map((w) => w.id);

    expect(stockWh).toBeDefined();
    expect(lots).toHaveLength(1);
    expect(allB2).toContain(lots[0]?.warehouseId);
    expect(Number(lots[0]?.qtyRemainingBase)).toBe(7);

    const [mainBranch] = await adminDb.select().from(branches).where(eq(branches.organizationId, org.id)).then((rows) => rows.filter((b) => b.isDefault));
    const lookup = async (headers: Record<string, string>) => {
      const res = await send(app, 'GET', '/api/masters/search?type=products&inStock=1', undefined, headers);

      return ((await res.json()) as { items: Array<{ stockOnHand: number }> }).items;
    };

    expect((await lookup(h)).map((p) => p.stockOnHand)).toEqual([7]);
    expect(await lookup({ 'x-branch-id': mainBranch?.id ?? '' })).toEqual([]);
  });
});
