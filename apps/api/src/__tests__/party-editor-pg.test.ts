import { describe, expect, it } from 'vitest';
import { createDb, customers, suppliers, withTenantTx } from '@tezaccount/db';
import { loadApiConfig } from '../config/env.js';
import { createApp } from '../app.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';

describe.skipIf(!process.env.RUN_PG_TESTS)('Party directory editor', () => {
  const config = loadApiConfig();
  const adminDb = createDb(config.databaseAdminUrl);
  const db = createDb(config.databaseUrl);

  it('loads the selected Customer and Supplier beyond the first 500 without returning other parties', async () => {
    const slug = 'editor-' + crypto.randomUUID().slice(0, 12);
    const { org } = await bootstrapTenantOrg(adminDb, { name: 'Directory', slug });
    const actorId = await ensureOrgOwnerUser(adminDb, org.id, slug + '@example.test');
    const app = createApp({
      adminDb, db,
      resolveSession: async () => ({ organizationId: org.id, actorId, actorRole: 'owner', isOrgAdmin: true, canOverrideWarranty: true }),
    });
    const batch = Array.from({ length: 501 }, (_, idx) => ({
      organizationId: org.id, accountNumber: String(idx), businessName: 'Party ' + String(idx).padStart(3, '0'),
    }));
    const ids = await withTenantTx(db, org.id, async (tx) => {
      const c = await tx.insert(customers).values(batch).returning({ id: customers.id, name: customers.businessName });
      const s = await tx.insert(suppliers).values(batch).returning({ id: suppliers.id, name: suppliers.businessName });

      return { customers: c.find((r) => r.name === 'Party 500')?.id, suppliers: s.find((r) => r.name === 'Party 500')?.id };
    });

    for (const entity of ['customers', 'suppliers'] as const) {
      const id = ids[entity];
      const field = entity === 'customers' ? 'customerId' : 'supplierId';
      const route = '/api/masters?slim=1&limit=1&entity=' + entity;
      const path = route + '&' + field + '=';
      const response = await app.request(path + id);

      expect(id).toBeTruthy();
      expect(response.status).toBe(200);
      expect.soft(await response.json()).toMatchObject({
        [entity]: [{ id, businessName: 'Party 500' }],
        totals: { [entity]: 1 },
        products: [], businessUnits: [], bankAccounts: [],
      });
      expect.soft(await (await app.request(path + crypto.randomUUID())).json()).toMatchObject({ [entity]: [] });
      expect.soft(await (await app.request(route)).json()).toMatchObject({ [entity]: [] });
      expect((await app.request(path + 'wrong')).status).toBe(400);
    }
  });
});
