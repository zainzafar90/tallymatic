import { describe, expect, it } from 'vitest';
import { createDb } from '@tezaccount/db';
import { createApp } from '../app.js';
import { loadApiConfig } from '../config/env.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';

describe.skipIf(!process.env.RUN_PG_TESTS)('Price List pages', () => {
  it('pages each collection separately, keeps hidden assignments intact and exports all rates from one list', async () => {
    const config = loadApiConfig();
    const adminDb = createDb(config.databaseAdminUrl);
    const db = createDb(config.databaseUrl);
    const slug = `pages-${crypto.randomUUID().slice(0, 12)}`;
    const { org } = await bootstrapTenantOrg(adminDb, { name: 'Price List pages', slug });
    const actorId = await ensureOrgOwnerUser(adminDb, org.id, `${slug}@example.test`);
    const app = createApp({
      db, adminDb, nodeEnv: 'test',
      resolveSession: async () => ({
        organizationId: org.id, actorId, actorRole: 'owner', canOverrideWarranty: true, isOrgAdmin: true,
      }),
    });
    const root = '/api/inventory/price-lists';
    const send = (path: string, body: unknown, method = 'POST') =>
      app.request(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const read = async (path: string) => {
      const result = await app.request(root + path);

      expect(result.status, await result.clone().text()).toBe(200);

      return result.json();
    };
    const create = async (path: string, key: string, body: unknown) => {
      const result = await send(path, body);

      expect(result.status, await result.clone().text()).toBe(201);

      return ((await result.json()) as Record<string, { id: string }>)[key]?.id ?? '';
    };

    await create('/api/masters/business-units', 'businessUnit', { code: 'GEN', name: 'General', colorHex: '#0F766E', isDefault: true });

    const createProduct = (code: string) => create('/api/masters/products', 'product', {
      code, name: `Panel ${code}`, salePriceMajor: '1200.30', purchaseCostMajor: '360',
    });
    const first = await createProduct('PANEL-A');
    const second = await createProduct('PANEL-B');
    const other = await createProduct('PANEL-C');
    const alice = await create('/api/masters/customers', 'customer', { businessName: 'Alice' });
    const bob = await create('/api/masters/customers', 'customer', { businessName: 'Bob' });
    const list = await create(root, 'priceList', {
      name: 'Dealer A', customerIds: [alice, bob], items: [
        { productId: first, customPriceMajor: '800.05' },
        { productId: second, customPriceMajor: '850.75', overrideDiscounts: true },
      ],
    });
    const alternate = await create(root, 'priceList', {
      name: 'Dealer B', items: [{ productId: other, customPriceMajor: '975' }],
    });

    const overview = await read(`?limit=1&offset=1&selectedId=${list}`);
    expect(overview).toMatchObject({
      total: 2, priceLists: [{ id: alternate, productCount: 1, customerCount: 0 }],
      selected: { id: list, productCount: 2, customerCount: 2 },
    });
    expect(await read(`?selectedId=${crypto.randomUUID()}`)).toMatchObject({ total: 2, selected: null });
    expect(overview).not.toHaveProperty('products');
    expect(overview).not.toHaveProperty('customers');
    expect(await read('?q=%25')).toMatchObject({ total: 0, priceLists: [] });
    expect(await read(`/${list}/products?customOnly=1&limit=1&offset=1`)).toMatchObject({
      total: 2, products: [{ id: second, salePrice: '1200.30', customPrice: '850.75', overrideDiscounts: true }],
    });
    expect(await read(`/${list}/products?q=panel-c`)).toMatchObject({
      total: 1, products: [{ id: other, customPrice: null, overrideDiscounts: null }],
    });

    const csv = await (await app.request(`${root}/${list}/export.csv`)).text();
    expect(csv).toContain('800.05');
    expect(csv).toContain('850.75');
    expect(csv).not.toContain('PANEL-C');

    const page = `/${list}/customers`;
    const assign = (customerIds: string[], scopeCustomerIds?: string[]) =>
      send(root + page, { customerIds, scopeCustomerIds }, 'PUT');

    expect(await read(`${page}?limit=1`)).toMatchObject({ total: 2, customers: [{ id: alice, assigned: true }] });
    expect((await assign([bob], [alice])).status).toBe(400);
    expect((await assign([], [alice])).status).toBe(200);
    expect(await read(`${page}?q=alice`)).toMatchObject({ total: 1, customers: [{ id: alice, assigned: false }] });
    expect(await read(`${page}?limit=1&offset=1`)).toMatchObject({ total: 2, customers: [{ id: bob, assigned: true }] });
    expect((await assign([alice], [alice])).status).toBe(200);
    expect(await read('?q=dealer%20a')).toMatchObject({ total: 1, priceLists: [{ id: list, customerCount: 2 }] });
    expect((await assign([bob])).status).toBe(200);
    expect(await read('?q=dealer%20a')).toMatchObject({ total: 1, priceLists: [{ id: list, customerCount: 1 }] });

    const rates = root + '/' + list + '/rates';
    const items = [
      { productId: first, customPriceMajor: '900' },
      { productId: second, customPriceMajor: '970.25' },
      { productId: first.toUpperCase(), customPriceMajor: '990.75', overrideDiscounts: true },
    ];

    expect(await (await send(rates, { items }, 'PUT')).json()).toMatchObject({ updatedCount: 2 });
    expect((await send(rates, {
      items: [...items.slice(0, 2), { productId: crypto.randomUUID(), customPriceMajor: '12' }],
    }, 'PUT')).status).toBe(404);
    expect(await read('/' + list + '/products?customOnly=1')).toMatchObject({
      total: 2,
      products: [
        { id: first, customPrice: '990.75', overrideDiscounts: true },
        { id: second, customPrice: '970.25', overrideDiscounts: false },
      ],
    });

    expect((await send(`${root}/${list}`, { status: 'inactive' }, 'PATCH')).status).toBe(200);
    expect((await assign([alice], [alice])).status).toBe(400);
    expect(await read('/options')).toEqual({ priceLists: [{ id: alternate, name: 'Dealer B', isDefault: false }] });
    expect((await app.request(`${root}/${crypto.randomUUID()}/products`)).status).toBe(404);
    expect((await app.request(`${root}/${list}/customers?limit=101`)).status).toBe(400);
  });
});
