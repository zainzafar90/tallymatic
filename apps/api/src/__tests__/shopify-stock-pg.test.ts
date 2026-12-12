import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { createDb, products, warehouses, withTenantTx } from '@tezaccount/db';
import { createApp } from '../app.js';
import { loadApiConfig } from '../config/env.js';
import { db, shop, today } from './workflow-shop.fixture.js';

const path = '/api/inventory/shopify-stock?warehouseId=';

describe.skipIf(!process.env.RUN_PG_TESTS)('Shopify stock snapshot', () => {
  it('reads only exact Warehouse quantities, including zero and duplicate SKUs, with every required grant', async () => {
    const { orgId, line, request } = await shop();
    const other = await shop();
    const { main, secondary, quarantine } = await withTenantTx(db, orgId, async tx => {
      const [main] = await tx.select().from(warehouses).where(eq(warehouses.isDefault, true));

      if (!main) {
        throw new Error('Missing Warehouse');
      }

      const [secondary, quarantine] = await tx.insert(warehouses).values([
        { organizationId: orgId, code: 'SECOND', name: 'Other' },
        { organizationId: orgId, code: 'BAD', name: 'Defective', warehouseType: 'quarantine_claim' },
      ]).returning();

      if (!secondary || !quarantine) {
        throw new Error('Missing test Warehouses');
      }

      await tx.insert(products).values({ organizationId: orgId, name: 'Same SKU', code: 'SKU2', sku: 'SKU1' });

      return { main, secondary, quarantine };
    });

    const adjustment = await request('inventory/adjustments', {
      productId: line.productId, warehouseId: secondary.id, qty: 5.0123, date: today, direction: 'in',
    });

    expect(adjustment.status).toBe(201);

    const grants = ['warehouses', 'stock_lots', 'products', 'shopify_sync'];
    const permissions: Record<string, string[]> = {};
    const app = createApp({
      db, adminDb: createDb(loadApiConfig().databaseAdminUrl), nodeEnv: 'test',
      resolveSession: async () => ({
        organizationId: orgId, actorId: crypto.randomUUID(), actorRole: 'viewer', canOverrideWarranty: false, permissions,
      }),
    });

    for (const missing of grants) {
      for (const key of grants) {
        permissions[key] = key === missing ? [] : ['view'];
      }

      expect((await app.request(path + main.id)).status).toBe(403);
    }

    permissions.shopify_sync = ['view'];
    const response = await app.request(path + main.id);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({ products: [
      { sku: 'SKU1', code: 'SKU1', onHand: '12.0000' }, { sku: 'SKU1', code: 'SKU2', onHand: '0' },
    ] });
    expect(JSON.stringify(body)).not.toMatch(/cost|price|supplier/i);
    expect(await (await app.request(path + secondary.id)).json()).toMatchObject({
      products: [{ code: 'SKU1', onHand: '5.0123' }, { code: 'SKU2', onHand: '0' }],
    });
    expect((await app.request(path + 'bad')).status).toBe(400);
    expect((await app.request(path + quarantine.id)).status).toBe(404);
    expect((await other.request(path.slice(5) + main.id)).status).toBe(404);
    expect(await (await request(path.slice(5) + main.id)).json()).toMatchObject({ products: body.products });
  });
});
