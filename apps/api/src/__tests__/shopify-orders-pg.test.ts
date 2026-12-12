import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { branches, createDb, idempotencyKeys, salesOrders, withTenantTx } from '@tezaccount/db';
import { createApp } from '../app.js';
import { loadApiConfig } from '../config/env.js';
import { runIdempotentTx } from '../infra/idempotency.js';
import { createSalesPipelineDocTx } from '../modules/sales/sales-pipeline-create.helper.js';
import { db, shop, today } from './workflow-shop.fixture.js';

const path = 'platform/shopify-orders';
const scope = 'POST:/api/public/webhooks/shopify';

describe.skipIf(!process.env.RUN_PG_TESTS)('Website Orders and Shopify Overview', () => {
  it('uses retained webhook provenance once across retries, reads current Sales Order data and respects the Branch', async () => {
    const { orgId, customerId, request, line } = await shop();
    const [other] = await withTenantTx(db, orgId, tx => tx.insert(branches)
      .values({ organizationId: orgId, code: 'ALT', name: 'Other Branch' }).returning());
    const [primary] = await withTenantTx(db, orgId, tx => tx.select().from(branches).where(eq(branches.isDefault, true)));
    const payload = {
      organizationId: orgId, docType: 'SO' as const, customerId, docDate: today,
      lines: [{ ...line, taxPct: 0, itemDiscountPct: 0 }],
    };
    const ingest = (requestPayload = payload) => withTenantTx(db, orgId, tx => runIdempotentTx(tx, {
      organizationId: orgId, scope, idempotencyKey: 'shopify:#718', statusCode: 201, requestPayload,
      execute: () => createSalesPipelineDocTx(tx, payload),
    }));
    const { result } = await ingest();

    expect((await ingest()).replayed).toBe(true);
    await expect(ingest({ ...payload, lines: [{ ...line, qty: 2, taxPct: 0, itemDiscountPct: 0 }] }))
      .rejects.toMatchObject({ statusCode: 409, code: 'IDEMPOTENCY_PAYLOAD_MISMATCH' });

    const [order] = await withTenantTx(db, orgId, tx => tx.update(salesOrders)
      .set({ status: 'cancelled', notes: 'edited' }).where(eq(salesOrders.id, result.id)).returning());
    const response = await request(path);

    expect(primary?.id).toBeTruthy();
    expect(order?.branchId).toEqual(primary?.id);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({
      total: 1, statuses: ['cancelled'],
      summary: [{ status: 'cancelled', count: 1, currencyCode: 'PKR', totalMinor: '100000' }],
      rows: [{
        shopifyNumber: '#718', docNumber: result.docNumber, docDate: today, receivedAt: expect.any(String),
        status: 'cancelled', currencyCode: 'PKR', totalMinor: '100000',
      }],
    });

    const app = createApp({
      db, adminDb: createDb(loadApiConfig().databaseAdminUrl), nodeEnv: 'test',
      resolveSession: async () => ({ organizationId: orgId, actorId: crypto.randomUUID(), actorRole: 'owner', canOverrideWarranty: true }),
    });
    const scoped = await app.request('/api/' + path, { headers: { 'X-Branch-Id': other?.id ?? '' } });
    const included = await app.request('/api/' + path, { headers: { 'X-Branch-Id': primary?.id ?? '' } });

    expect(await scoped.json()).toEqual({ total: 0, statuses: [], summary: [], rows: [] });
    expect(await included.json()).toMatchObject({ total: 1, rows: [{ shopifyNumber: '#718' }] });
  });

  it('rejects unrelated, ambiguous, malformed and cross-Organization evidence even if notes claim a Shopify origin', async () => {
    const own = await shop();
    const foreign = await shop();
    const remote = await withTenantTx(db, foreign.orgId, async tx => {
      const [order] = await tx.insert(salesOrders).values({
        organizationId: foreign.orgId, customerId: foreign.customerId, docNumber: 'FOREIGN', docDate: today,
      }).returning();

      return order;
    });

    await withTenantTx(db, own.orgId, async tx => {
      const orders = await tx.insert(salesOrders).values(Array.from({ length: 9 }, (_, i) => ({
        organizationId: own.orgId, customerId: own.customerId, docDate: today, docNumber: 'SO-' + i,
        docType: i === 4 ? 'SQ' : 'SO', notes: 'Shopify Order #' + i,
      }))).returning();
      const event = (i: number) => ({
        organizationId: own.orgId, scope, idempotencyKey: 'shopify:#' + i, statusCode: 201,
        responseJson: { id: orders[i]?.id, docNumber: orders[i]?.docNumber, docType: 'SO' },
      });

      await tx.insert(idempotencyKeys).values([
        { ...event(0), scope: 'POST:/api/sales/orders' }, { ...event(1), statusCode: 0 },
        { ...event(2), idempotencyKey: 'other:#2' }, { ...event(3), idempotencyKey: 'shopify: ' },
        event(4), { ...event(5), responseJson: { ...event(5).responseJson, docNumber: 'wrong' } },
        event(6), { ...event(6), idempotencyKey: 'shopify:duplicate' },
        { ...event(7), responseJson: { ...event(7).responseJson, docType: 'SQ' } },
        { ...event(9), responseJson: { id: remote?.id, docType: 'SO', docNumber: remote?.docNumber } },
        { ...event(10), responseJson: { id: 'broken', docType: 'SO', docNumber: 'SO-8' } },
      ]);
    });

    for (const tenant of [own, foreign]) {
      expect(await (await tenant.request(path)).json()).toEqual({ total: 0, statuses: [], summary: [], rows: [] });
    }
  });

  it('groups exact values across pages by status and currency with literal number searches and inclusive Sales Order dates', async () => {
    const { orgId, customerId, request, past } = await shop();

    await withTenantTx(db, orgId, async tx => {
      const rows = await tx.insert(salesOrders).values(Array.from({ length: 5 }, (_, i) => ({
        organizationId: orgId, customerId, docNumber: 'SO-' + i, docDate: i === 4 ? past : today,
        totalMinor: i === 0 ? 9007199254740993n : 15n, status: i === 3 ? 'cancelled' : 'approved',
        currencyCode: i === 2 ? 'USD' : 'PKR',
      }))).returning();

      await tx.insert(idempotencyKeys).values(rows.map((order, i) => ({
        organizationId: orgId, scope, idempotencyKey: i === 0 ? 'shopify:WX%_9' : 'shopify:WX-' + i,
        statusCode: 201, responseJson: { id: order.id, docType: 'SO', docNumber: order.docNumber, total: 0 },
      })));
    });

    const range = path + '?fromDate=' + today + '&toDate=' + today;
    const approved = range + '&status=approved&limit=1';
    const page = await (await request(approved)).json();

    expect(page).toMatchObject({
      total: 3, statuses: ['approved', 'cancelled'],
      summary: [
        { status: 'approved', currencyCode: 'PKR', count: 2, totalMinor: '9007199254741008' },
        { status: 'approved', currencyCode: 'USD', count: 1, totalMinor: '15' },
      ],
    });
    expect(page.rows).toHaveLength(1);
    expect((await (await request(approved + '&offset=1')).json()).rows).not.toEqual(page.rows);
    expect(await (await request(range)).json()).toMatchObject({ total: 4 });
    expect(await (await request(path + '?q=so-4')).json()).toMatchObject({ total: 1, rows: [{ docDate: past }] });
    expect(await (await request(range + '&q=wx%25_')).json()).toMatchObject({ total: 1, rows: [{ totalMinor: '9007199254740993' }] });
    expect((await request(path + '?fromDate=' + today + '&toDate=' + past)).status).toBe(400);
    expect((await request(path + '?limit=101')).status).toBe(400);
  });

  it('requires a platform role and both Shopify and Sales Order view grants', async () => {
    const { orgId } = await shop();
    const adminDb = createDb(loadApiConfig().databaseAdminUrl);

    for (const actorRole of ['manager', 'clerk'] as const) {
      const permissions = { shopify_sync: ['view'], sales_orders: [] as string[] };
      const app = createApp({
        db, adminDb, nodeEnv: 'test',
        resolveSession: async () => ({
          organizationId: orgId, actorId: crypto.randomUUID(), actorRole, canOverrideWarranty: false, permissions,
        }),
      });

      expect((await app.request('/api/' + path)).status).toBe(403);
      permissions.sales_orders.push('view');
      expect((await app.request('/api/' + path)).status).toBe(actorRole === 'manager' ? 200 : 403);
      permissions.shopify_sync = [];
      expect((await app.request('/api/' + path)).status).toBe(403);
    }
  });
});
