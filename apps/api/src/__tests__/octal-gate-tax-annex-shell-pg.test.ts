import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb } from '@tezaccount/db';
import { createApp } from '../app.js';
import { todayIsoDate } from '../infra/tenant-context.js';
import { createBusinessUnit } from '../modules/masters/business-unit-masters.service.js';
import { createCustomer } from '../modules/masters/customer-masters.service.js';
import { createProduct } from '../modules/masters/product-masters.service.js';
import { createSupplier } from '../modules/masters/supplier-masters.service.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tezaccount_admin@127.0.0.1:5435/tezaccount';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tezaccount_app:tezaccount_app_dev@127.0.0.1:5435/tezaccount';
const PERIOD = 'fromDate=2020-01-01&toDate=2099-12-31';

function postJson(app: ReturnType<typeof createApp>, path: string, body: unknown, key?: string) {
  return app.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(key ? { 'Idempotency-Key': key } : {}) },
    body: JSON.stringify(body),
  });
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Octal opening gate, tax annex guards, shell summary', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('refuses a second opening JN, excludes opening docs from H1, requires a period, keeps shell payload tiny', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const tenant = await bootstrapTenantOrg(adminDb, { name: `OctalCo ${suffix}`, slug: `octal-${suffix}` });
    const ownerId = await ensureOrgOwnerUser(adminDb, tenant.org.id, `octal-${suffix}@tezaccount.pk`);
    await adminDb.execute(sql`UPDATE organizations SET ntn = '1234567-8', stn = '1234567890123' WHERE id = ${tenant.org.id}`);
    const app = createApp({
      db: appDb,
      adminDb,
      resolveSession: async () => ({ organizationId: tenant.org.id, actorId: ownerId, actorRole: 'owner', canOverrideWarranty: true }),
    });
    const openingCsv = 'accountCode,debit,credit\n230901,500,0\n310201,0,500';

    expect((await postJson(app, '/api/platform/import', { entityType: 'opening_balances', entryDate: today, csvText: openingCsv }, `ob1-${suffix}`)).status).toBe(201);

    const second = await postJson(app, '/api/platform/import', { entityType: 'opening_balances', entryDate: today, csvText: openingCsv }, `ob2-${suffix}`);

    expect(second.status).toBe(409);
    expect(((await second.json()) as { code?: string }).code).toBe('OPENING_ALREADY_IMPORTED');

    const [{ businessUnit }, { supplier }, { customer }] = await Promise.all([
      createBusinessUnit(appDb, { organizationId: tenant.org.id, code: 'GEN', name: 'General', colorHex: '#0F766E', priorityRank: 1, isDefault: true }),
      createSupplier(appDb, { organizationId: tenant.org.id, businessName: 'Annex Supplier', termDays: 30, defaultSupplierWarrantyDays: 90, isTaxFiler: true }),
      createCustomer(appDb, { organizationId: tenant.org.id, businessName: 'Annex Buyer', termDays: 15, defaultDiscountPct: 0, isTaxFiler: true }),
    ]);
    const { product } = await createProduct(appDb, {
      organizationId: tenant.org.id, name: 'Annex Widget', productType: 'stock', defaultBusinessUnitId: businessUnit.id,
      salePriceMajor: 1000, purchaseCostMajor: 600, lowStockThreshold: 1, trackLots: true, trackSerials: false,
      trackShelfExpiry: false, warrantyCapPolicy: 'capped_by_supplier', supplierWarrantyBufferDays: 0,
    });

    expect((await postJson(app, '/api/purchases/bills', { supplierId: supplier.id, billDate: today, lines: [{ productId: product.id, qty: 5, unitCostMajor: 600 }] })).status).toBe(201);

    const realInv = await postJson(app, '/api/sales/invoices', { customerId: customer.id, invoiceDate: today, lines: [{ productId: product.id, qty: 1, unitPriceMajor: 1000 }] });
    const openingInv = await postJson(app, '/api/sales/invoices', { customerId: customer.id, invoiceDate: today, lines: [{ productId: product.id, qty: 2, unitPriceMajor: 1000 }] });

    expect(realInv.status).toBe(201);
    expect(openingInv.status).toBe(201);

    const { invoiceId } = (await openingInv.json()) as { invoiceId: string };

    await adminDb.execute(sql`ALTER TABLE sales_invoices DISABLE TRIGGER USER`);
    await adminDb.execute(sql`UPDATE sales_invoices SET reference = 'OPENING-BALANCE' WHERE id = ${invoiceId}`);
    await adminDb.execute(sql`ALTER TABLE sales_invoices ENABLE TRIGGER USER`);

    const h1 = (await (await app.request(`/api/tax/iris/annex-h1?${PERIOD}`)).json()) as {
      rows: Array<{ soldQty: number; hsCode: string }>;
    };

    expect(h1.rows[0]?.soldQty).toBe(1);
    expect(h1.rows[0]?.hsCode).toBe('MISSING');
    expect((await app.request('/api/tax/iris/annex-h1')).status).toBe(400);
    expect((await app.request('/api/tax/iris/annex-j')).status).toBe(400);

    const shell = await app.request('/api/shell/summary');
    const shellBody = await shell.text();

    expect(shell.status).toBe(200);
    expect(shellBody.length).toBeLessThan(5 * 1024);
    expect(JSON.parse(shellBody)).toEqual({
      atRiskLots: expect.any(Number),
      branches: [expect.objectContaining({ isDefault: true })],
    });
  });
});
