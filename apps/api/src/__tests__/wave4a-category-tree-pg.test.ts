import { describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { createDb } from '@tezaccount/db';
import { createApp } from '../app.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tezaccount_admin@127.0.0.1:5435/tezaccount';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tezaccount_app:tezaccount_app_dev@127.0.0.1:5435/tezaccount';

interface CatRow {
  id: string;
  name: string;
  parentId?: string | null;
  path?: string;
  depth?: number;
  productCount?: number;
  subtreeProductCount?: number;
  fullPathName?: string;
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Wave 4A: 5-level materialized category tree, subtree filtering, and cycle safety (PG 17)', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('supports 5-level hierarchy, sibling uniqueness, fast subtree filter, reparent cascade, cycle/depth guards, and flat split', async () => {
    const sfx = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const tenant = await bootstrapTenantOrg(adminDb, { name: `TreeOrg ${sfx}`, slug: `treeorg-${sfx}` });
    const orgId = tenant.org.id;
    const ownerId = await ensureOrgOwnerUser(adminDb, orgId, `tree-${sfx}@tezaccount.pk`);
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
    const post = (p: string, b: Record<string, unknown>) =>
      app.request(p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
    const patch = (p: string, b: Record<string, unknown>) =>
      app.request(p, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
    const mkCat = async (name: string, parentId?: string | null): Promise<CatRow> => {
      const res = await post('/api/masters/categories', { name, parentId: parentId ?? null });
      const body = (await res.json()) as { category?: CatRow };

      expect(res.status, JSON.stringify(body)).toBe(201);

      return body.category ?? { id: '', name };
    };

    const l0 = await mkCat('Accessories');
    const l1 = await mkCat('Glass Protector', l0.id);
    const l2 = await mkCat('iPhone', l1.id);
    const l3 = await mkCat('15 Series', l2.id);
    const l4 = await mkCat('15 Pro Max OG', l3.id);

    expect(l4.depth).toBe(4);
    expect(l4.path).toBe(`/${l0.id}/${l1.id}/${l2.id}/${l3.id}/${l4.id}/`);

    const batRoot = await mkCat('Battery');
    const batOrig = await mkCat('Original', batRoot.id);
    const glassOrig = await mkCat('Original', l1.id);

    expect(batOrig.id).not.toBe(glassOrig.id);

    const dupSib = await post('/api/masters/categories', { name: 'original', parentId: batRoot.id });

    expect(dupSib.status).toBe(409);

    const prodRes = await post('/api/masters/products', {
      code: `GLS-${sfx}`,
      name: `15 Pro Max Glass ${sfx}`,
      productType: 'stock',
      categoryId: l4.id,
      salePriceMajor: '1200',
      purchaseCostMajor: '600',
    });
    const prod = ((await prodRes.json()) as { product: { id: string } }).product;

    expect(prodRes.status).toBe(201);

    const byRoot = (await (await app.request(`/api/masters?entity=products&categoryId=${l0.id}`)).json()) as {
      products: Array<{ id: string }>;
      categories: CatRow[];
    };
    const byMid = (await (await app.request(`/api/masters?entity=products&categoryId=${l2.id}`)).json()) as {
      products: Array<{ id: string }>;
    };
    const posSearch = (await (await app.request(`/api/masters/search?type=products&categoryId=${l1.id}`)).json()) as {
      items: Array<{ id: string }>;
    };

    expect(byRoot.products.some((p) => p.id === prod.id)).toBe(true);
    expect(byMid.products.some((p) => p.id === prod.id)).toBe(true);
    expect(posSearch.items.some((p) => p.id === prod.id)).toBe(true);
    expect(byRoot.categories.find((c) => c.id === l0.id)?.subtreeProductCount).toBe(1);
    expect(byRoot.categories.find((c) => c.id === l4.id)?.fullPathName).toBe('Accessories › Glass Protector › iPhone › 15 Series › 15 Pro Max OG');

    const cycleRes = await patch(`/api/masters/categories/${l0.id}`, { parentId: l4.id });

    expect(cycleRes.status).toBe(400);
    expect(((await cycleRes.json()) as { code?: string }).code).toBe('CATEGORY_CYCLE');

    const panelsRoot = await mkCat('Panels');
    const moveRes = await patch(`/api/masters/categories/${l3.id}`, { parentId: panelsRoot.id });

    expect(moveRes.status, await moveRes.text()).toBe(200);

    const underPanels = (await (await app.request(`/api/masters?entity=products&categoryId=${panelsRoot.id}`)).json()) as {
      products: Array<{ id: string }>;
      categories: CatRow[];
    };
    const movedLeaf = underPanels.categories.find((c) => c.id === l4.id);

    expect(underPanels.products.some((p) => p.id === prod.id)).toBe(true);
    expect(movedLeaf?.depth).toBe(2);
    expect(movedLeaf?.path).toBe(`/${panelsRoot.id}/${l3.id}/${l4.id}/`);

    const d5 = await mkCat('L5', l4.id);
    const d6 = await mkCat('L6', d5.id);
    const d7 = await mkCat('L7', d6.id);
    const d8 = await mkCat('L8', d7.id);
    const d9 = await mkCat('L9', d8.id);
    const d10 = await mkCat('L10', d9.id);
    const tooDeep = await post('/api/masters/categories', { name: 'L11', parentId: d10.id });

    expect(d10.depth).toBe(8);
    expect(tooDeep.status).toBe(400);
    expect(((await tooDeep.json()) as { code?: string }).code).toBe('CATEGORY_MAX_DEPTH');

    const raceA = await mkCat(`RaceA-${sfx}`);
    const raceB = await mkCat(`RaceB-${sfx}`);
    const [r1, r2] = await Promise.all([
      patch(`/api/masters/categories/${raceA.id}`, { parentId: raceB.id }),
      patch(`/api/masters/categories/${raceB.id}`, { parentId: raceA.id }),
    ]);

    expect([r1.status, r2.status].filter((s) => s === 200).length).toBe(1);
    expect([r1.status, r2.status].filter((s) => s === 400).length).toBe(1);

    const flatCat = await mkCat('Chargers : Fast PD');
    const flatProdRes = await post('/api/masters/products', {
      code: `CHG-${sfx}`,
      name: `PD 65W Brick ${sfx}`,
      productType: 'stock',
      categoryId: flatCat.id,
      salePriceMajor: '2500',
      purchaseCostMajor: '1400',
    });
    const flatProd = ((await flatProdRes.json()) as { product: { id: string } }).product;

    expect(flatProdRes.status).toBe(201);

    const archivedAncestor = await mkCat('Archive');
    const existing = await mkCat('Existing');
    const archivedLeaf = await mkCat('Leaf', existing.id);

    for (const archived of [archivedAncestor, archivedLeaf]) {
      const res = await patch(`/api/masters/categories/${archived.id}`, { status: 'inactive' });

      expect(res.status).toBe(200);
    }

    for (const segments of [['Archive', 'New'], ['Existing', 'Leaf']]) {
      const blocked = await post('/api/masters/categories/split-flat', {
        items: [{ categoryId: flatCat.id, segments }],
      });

      expect(blocked.status).toBe(400);
      expect(await blocked.json()).toMatchObject({ code: 'ARCHIVED_CATEGORY' });
    }

    const splitRes = await post('/api/masters/categories/split-flat', {
      items: [{ categoryId: flatCat.id, segments: ['Chargers', 'Fast PD'] }],
    });

    expect(splitRes.status, await splitRes.text()).toBe(200);

    const afterSplit = (await (await app.request('/api/masters?entity=products')).json()) as { categories: CatRow[] };
    const chargersRoot = afterSplit.categories.find((c) => c.name === 'Chargers' && !c.parentId);
    const fastPd = afterSplit.categories.find((c) => c.id === flatCat.id);

    expect(chargersRoot).toBeDefined();
    expect(fastPd?.parentId).toBe(chargersRoot?.id);
    expect(fastPd?.name).toBe('Fast PD');

    const underChargers = (await (await app.request(`/api/masters?entity=products&categoryId=${chargersRoot?.id ?? ''}`)).json()) as {
      products: Array<{ id: string }>;
    };

    expect(underChargers.products.some((p) => p.id === flatProd.id)).toBe(true);

    const idxRes = await adminDb.execute(sql`
      SELECT indexname FROM pg_indexes
      WHERE tablename IN ('categories', 'products')
        AND indexname IN ('idx_categories_org_path_prefix', 'idx_products_org_category', 'uq_categories_org_parent_lower_name')
    `);

    expect(idxRes.rows.length).toBe(3);
  });
});
