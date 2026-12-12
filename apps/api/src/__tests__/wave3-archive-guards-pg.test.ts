import { describe, expect, it } from 'vitest';
import { createDb } from '@tezaccount/db';
import { createApp } from '../app.js';
import { todayIsoDate } from '../infra/tenant-context.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tezaccount_admin@127.0.0.1:5435/tezaccount';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tezaccount_app:tezaccount_app_dev@127.0.0.1:5435/tezaccount';

describe.skipIf(!process.env.RUN_PG_TESTS)('Wave 3: archive guards and historical/offline exceptions (PG 17)', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('hides archived records from search, blocks new SI/VI, and still allows offline POS and historical returns', async () => {
    const sfx = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const tenant = await bootstrapTenantOrg(adminDb, { name: `ArcGuard ${sfx}`, slug: `arcguard-${sfx}` });
    const orgId = tenant.org.id;
    const ownerId = await ensureOrgOwnerUser(adminDb, orgId, `arc-${sfx}@tezaccount.pk`);
    const app = createApp({
      db: appDb,
      adminDb,
      nodeEnv: 'test',
      resolveSession: async () => ({
        organizationId: orgId,
        actorId: ownerId,
        actorRole: 'owner',
        canOverrideWarranty: true,
        isOrgAdmin: true,
      }),
    });
    const post = (path: string, body: Record<string, unknown>, idem?: string) =>
      app.request(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(idem ? { 'Idempotency-Key': idem } : {}) },
        body: JSON.stringify(body),
      });
    const patch = (path: string, body: Record<string, unknown>) =>
      app.request(path, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

    expect((await post('/api/masters/business-units', { code: 'GEN', name: 'General', colorHex: '#10b981', isDefault: true })).status).toBe(201);

    const custA = ((await (await post('/api/masters/customers', { businessName: `Active Cust ${sfx}`, termDays: 15, creditLimitMajor: '500000' })).json()) as { customer: { id: string } }).customer;
    const custB = ((await (await post('/api/masters/customers', { businessName: `Old Cust ${sfx}`, termDays: 15, creditLimitMajor: '500000' })).json()) as { customer: { id: string } }).customer;
    const supA = ((await (await post('/api/masters/suppliers', { businessName: `Active Sup ${sfx}`, termDays: 15 })).json()) as { supplier: { id: string } }).supplier;
    const supB = ((await (await post('/api/masters/suppliers', { businessName: `Old Sup ${sfx}`, termDays: 15 })).json()) as { supplier: { id: string } }).supplier;
    const prodA = ((await (await post('/api/masters/products', { code: `ACT-${sfx}`, name: `Active Glass ${sfx}`, productType: 'stock', salePriceMajor: '1000', purchaseCostMajor: '500' })).json()) as { product: { id: string } }).product;
    const prodB = ((await (await post('/api/masters/products', { code: `OLD-${sfx}`, name: `Old Battery ${sfx}`, productType: 'stock', salePriceMajor: '1500', purchaseCostMajor: '800' })).json()) as { product: { id: string } }).product;

    const today = todayIsoDate();
    const seedBill = await post('/api/purchases/bills', {
      supplierId: supA.id,
      billDate: today,
      lines: [
        { productId: prodA.id, qty: 10, unitCostMajor: '500', taxRatePct: 0 },
        { productId: prodB.id, qty: 10, unitCostMajor: '800', taxRatePct: 0 },
      ],
    }, `arc-seed-vi-${sfx}`);

    expect(seedBill.status, await seedBill.text()).toBe(201);

    const priorSi = await post('/api/sales/invoices', {
      customerId: custA.id,
      invoiceDate: today,
      lines: [{ productId: prodB.id, qty: 3, taxRatePct: 0 }],
    }, `arc-seed-si-${sfx}`);
    const priorSiBody = (await priorSi.json()) as { invoiceId: string };

    expect(priorSi.status).toBe(201);

    const priorDetail = (await (await app.request(`/api/sales/invoices/${priorSiBody.invoiceId}/detail`)).json()) as {
      lines: Array<{ id: string }>;
    };
    const priorLineId = priorDetail.lines[0]?.id ?? '';

    expect(priorLineId).toBeTruthy();

    expect((await patch(`/api/masters/customers/${custB.id}`, { status: 'inactive' })).status).toBe(200);
    expect((await patch(`/api/masters/suppliers/${supB.id}`, { status: 'inactive' })).status).toBe(200);
    expect((await patch(`/api/masters/products/${prodB.id}`, { status: 'inactive' })).status).toBe(200);

    const searchDefault = (await (await app.request(`/api/masters/search?type=products&q=${encodeURIComponent(sfx)}`)).json()) as { items: Array<{ id: string }> };
    const searchAll = (await (await app.request(`/api/masters/search?type=products&q=${encodeURIComponent(sfx)}&includeInactive=1`)).json()) as { items: Array<{ id: string }> };

    expect(searchDefault.items.some((i) => i.id === prodB.id)).toBe(false);
    expect(searchAll.items.some((i) => i.id === prodB.id)).toBe(true);

    const blockedCustSi = await post('/api/sales/invoices', {
      customerId: custB.id,
      invoiceDate: today,
      lines: [{ productId: prodA.id, qty: 1, taxRatePct: 0 }],
    }, `arc-blk-c-${sfx}`);

    expect(blockedCustSi.status).toBe(400);
    expect(((await blockedCustSi.json()) as { code?: string }).code).toBe('ARCHIVED_CUSTOMER');

    const blockedProdSi = await post('/api/sales/invoices', {
      customerId: custA.id,
      invoiceDate: today,
      lines: [{ productId: prodB.id, qty: 1, taxRatePct: 0 }],
    }, `arc-blk-p-${sfx}`);

    expect(blockedProdSi.status).toBe(400);
    expect(((await blockedProdSi.json()) as { code?: string }).code).toBe('ARCHIVED_PRODUCT');

    const blockedSupVi = await post('/api/purchases/bills', {
      supplierId: supB.id,
      billDate: today,
      lines: [{ productId: prodA.id, qty: 1, unitCostMajor: '500', taxRatePct: 0 }],
    }, `arc-blk-s-${sfx}`);

    expect(blockedSupVi.status).toBe(400);
    expect(((await blockedSupVi.json()) as { code?: string }).code).toBe('ARCHIVED_SUPPLIER');

    const blockedProdVi = await post('/api/purchases/bills', {
      supplierId: supA.id,
      billDate: today,
      lines: [{ productId: prodB.id, qty: 1, unitCostMajor: '800', taxRatePct: 0 }],
    }, `arc-blk-vp-${sfx}`);

    expect(blockedProdVi.status).toBe(400);
    expect(((await blockedProdVi.json()) as { code?: string }).code).toBe('ARCHIVED_PRODUCT');

    const retryId = `arc-offline-${sfx}`;
    const sale = {
      saleDate: today,
      paymentMode: 'cash',
      tenderedMajor: '1500',
      clientOfflineId: retryId,
      lines: [{ productId: prodB.id, qty: 1, taxRatePct: 0 }],
    };
    const staleOnline = await post('/api/pos/checkout', sale, retryId);

    expect(staleOnline.status).toBe(400);
    expect(await staleOnline.json()).toMatchObject({ code: 'ARCHIVED_PRODUCT' });
    expect((await post('/api/pos/checkout', { ...sale, capturedOffline: true }, retryId)).status).toBe(400);

    const queued = {
      ...sale,
      capturedOffline: true,
      acceptedQuote: {
        priceListId: null, totalMinor: '150000',
        lines: [{ productId: prodB.id, unitPriceMinor: '150000', discountMinor: '0', lineTotalMinor: '150000' }],
      },
    };
    const offlinePos = await post('/api/pos/checkout', queued, retryId);

    expect(offlinePos.status, await offlinePos.clone().text()).toBe(201);
    expect(await (await post('/api/pos/checkout', queued, retryId)).json()).toMatchObject({ replayed: true });

    const historicalReturn = await post('/api/sales/credits', {
      invoiceId: priorSiBody.invoiceId,
      creditDate: today,
      restockType: 'good_stock',
      notes: 'Customer returned archived SKU',
      lines: [{ invoiceLineId: priorLineId, productId: prodB.id, qty: 1 }],
    }, `arc-sc-${sfx}`);

    expect(historicalReturn.status, await historicalReturn.text()).toBe(201);
  });
});
