import { describe, expect, it } from 'vitest';
import { createDb } from '@tallymatic/db';
import { createApp } from '../app.js';
import { bootstrapTenantOrg } from '../modules/tenant/bootstrap-tenant.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tallymatic_admin@127.0.0.1:5435/tallymatic';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tallymatic_app:tallymatic_app_dev@127.0.0.1:5435/tallymatic';

describe.skipIf(!process.env.RUN_PG_TESTS)('Categories CRUD, product counts, and archiving (PG 17)', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('creates, counts assigned products, renames with duplicate guard, archives, and restores categories', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const tenant = await bootstrapTenantOrg(adminDb, { name: `CatOrg ${suffix}`, slug: `catorg-${suffix}` });
    const orgId = tenant.org.id;
    const app = createApp({
      db: appDb,
      adminDb,
      nodeEnv: 'test',
      resolveSession: async () => ({
        organizationId: orgId,
        actorId: tenant.org.id,
        actorRole: 'owner',
        canOverrideWarranty: true,
        isOrgAdmin: true,
      }),
    });

    const createOne = await app.request('/api/masters/categories', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Batteries' }),
    });
    const createdOne = (await createOne.json()) as { ok: boolean; category: { id: string; name: string; status: string } };

    expect(createOne.status).toBe(201);
    expect(createdOne.category.status).toBe('active');

    const createTwo = await app.request('/api/masters/categories', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Chargers' }),
    });

    expect(createTwo.status).toBe(201);

    const prodRes = await app.request('/api/masters/products', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code: `BAT-${suffix}`,
        name: 'Lithium Pack 12V',
        productType: 'stock',
        categoryId: createdOne.category.id,
        salePriceMajor: '1500',
        purchaseCostMajor: '1000',
        lowStockThreshold: 5,
      }),
    });

    expect(prodRes.status).toBe(201);

    const listBefore = await app.request('/api/masters?entity=products');
    const overviewBefore = (await listBefore.json()) as {
      categories: Array<{ id: string; name: string; status: string; productCount: number }>;
    };
    const batBefore = overviewBefore.categories.find((c) => c.id === createdOne.category.id);

    expect(batBefore?.productCount).toBe(1);

    const dupRename = await app.request(`/api/masters/categories/${createdOne.category.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Chargers' }),
    });

    expect(dupRename.status).toBe(409);

    const renamedRes = await app.request(`/api/masters/categories/${createdOne.category.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Solar Batteries' }),
    });
    const renamed = (await renamedRes.json()) as { ok: boolean; category: { name: string } };

    expect(renamedRes.status).toBe(200);
    expect(renamed.category.name).toBe('Solar Batteries');

    const archiveRes = await app.request(`/api/masters/categories/${createdOne.category.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'inactive' }),
    });
    const archived = (await archiveRes.json()) as { ok: boolean; category: { status: string } };

    expect(archiveRes.status).toBe(200);
    expect(archived.category.status).toBe('inactive');

    const restoreRes = await app.request(`/api/masters/categories/${createdOne.category.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'active' }),
    });
    const restored = (await restoreRes.json()) as { ok: boolean; category: { status: string } };

    expect(restoreRes.status).toBe(200);
    expect(restored.category.status).toBe('active');
  });
});
