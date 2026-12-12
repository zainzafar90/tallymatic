import { describe, expect, it } from 'vitest';
import { createDb, withTenantTx } from '@tezaccount/db';
import { createApp } from '../app.js';
import { loadApiConfig } from '../config/env.js';
import { todayIsoDate, type AuthenticatedContext } from '../infra/tenant-context.js';
import { queryPartyBalancesAsOfTx } from '../modules/ledger/party-ledger.query.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';

describe.skipIf(!process.env.RUN_PG_TESTS)('Filtered directories', () => {
  it('matches ledger controls, searches all contacts, stabilizes ties and masks payables without side effects', async () => {
    const config = loadApiConfig();
    const adminDb = createDb(config.databaseAdminUrl);
    const db = createDb(config.databaseUrl);
    const slug = 'dirs-' + crypto.randomUUID().slice(0, 12);
    const { org } = await bootstrapTenantOrg(adminDb, { name: 'Directories', slug });
    const actorId = await ensureOrgOwnerUser(adminDb, org.id, slug + '@example.test');
    let session: AuthenticatedContext = { actorId, organizationId: org.id, actorRole: 'owner', isOrgAdmin: true, canOverrideWarranty: true };
    const app = createApp({ db, adminDb, nodeEnv: 'test', resolveSession: async () => session });
    const send = async (path: string, body: unknown, method = 'POST') => {
      const response = await app.request('/api/' + path, {
        method, headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() }, body: JSON.stringify(body),
      });

      expect(response.status, await response.clone().text()).toBe(method === 'POST' ? 201 : 200);

      return response.json();
    };
    const create = async (path: string, field: string, body: unknown) => {
      const result = await send('masters/' + path, body) as Record<string, { id: string }>;

      return result[field]?.id ?? '';
    };
    const read = async (path: string) => {
      const response = await app.request('/api/' + path);

      expect(response.status, await response.clone().text()).toBe(200);

      return response.json();
    };
    const date = todayIsoDate();
    const unit = await create('business-units', 'businessUnit', { code: 'OPS', name: 'Operations', priorityRank: 1 });
    const other = await create('business-units', 'businessUnit', { code: 'ALT', name: 'Other', priorityRank: 2 });
    const root = await create('categories', 'category', { name: 'Panels' });
    const child = await create('categories', 'category', { name: 'LCD', parentId: root });
    const product = (code: string, defaultBusinessUnitId = unit, categoryId = child) =>
      create('products', 'product', {
        code, name: 'Display ' + code, defaultBusinessUnitId, salePriceMajor: '950.02',
        categoryId, purchaseCostMajor: '300.01', lowStockThreshold: 1,
      });
    const cable = await product('ABC');
    const spare = await product('XYZ');
    const stock = await product('SPARE', other, root);
    const customerIds: string[] = [];
    const supplierIds: string[] = [];

    for (const [i, name] of ['Alpha', 'Beta', 'Gamma'].entries()) {
      const fields = {
        businessName: 'Dealer ' + name, contactName: name + ' Contact', email: name + '@mail.test',
        phone: '773' + i, mobile: '4433' + i, termDays: 15,
      };

      customerIds.push(await create('customers', 'customer', { ...fields, accountNumber: 'CUST-' + i }));
      supplierIds.push(await create('suppliers', 'supplier', { ...fields, accountNumber: 'SUPP-' + i }));
    }

    for (let idx = 0; idx < 2; idx += 1) {
      await send('purchases/bills', {
        supplierId: supplierIds[idx], billDate: date,
        lines: [{ productId: idx === 0 ? cable : stock, qty: 2 + idx, unitCostMajor: '300.01' }],
      });
      await send('sales/invoices', {
        customerId: customerIds[idx], invoiceDate: date,
        lines: [{ productId: idx === 0 ? cable : stock, qty: 1, unitPriceMajor: '950.02' }],
      });
    }

    const customers = 'sales/customers?';
    const suppliers = 'purchases/suppliers?';
    const products = 'masters?entity=products&categoryId=' + root + '&';
    const filtered = products + 'businessUnitId=' + unit + '&status=active&minAmount=950.02&maxAmount=950.02&';

    const options = await read('masters/categories');
    expect(options).toMatchObject({ categories: [{ id: child, parentId: root }, { id: root }] });
    expect(options).not.toHaveProperty('products');
    expect(await read(filtered + 'stockFilter=low_stock')).toMatchObject({ totals: { products: 1 }, products: [{ id: cable, stockOnHand: 1 }] });
    expect(await read(filtered + 'stockFilter=out_of_stock')).toMatchObject({ totals: { products: 1 }, products: [{ id: spare, stockOnHand: 0 }] });
    expect(await read(products + 'stockFilter=in_stock')).toMatchObject({ totals: { products: 1 }, products: [{ id: stock, stockOnHand: 2 }] });
    expect(await read(products + 'sortBy=stockOnHand&sortDir=desc&limit=2')).toMatchObject({ totals: { products: 3 }, products: [{ id: stock }, { id: cable }] });
    expect(await read(products + 'sortBy=category&limit=1&offset=1')).toMatchObject({ totals: { products: 3 } });
    expect(await read(products + 'stockFilter=low_stock&limit=1&offset=50')).toMatchObject({ totals: { products: 1 }, products: [] });
    expect(await read(products + 'minAmount=950.03')).toMatchObject({ totals: { products: 0 } });
    expect(await read(products + 'q=ABC')).toMatchObject({ totals: { products: 1 }, products: [{ id: cable }] });

    for (const [endpoint, group, ids] of [[customers, 'customers', customerIds], [suppliers, 'suppliers', supplierIds]] as const) {
      for (const token of ['Beta%40mail', 'Dealer%2044331', 'Contact%207731']) {
        expect(await read(endpoint + 'q=' + token)).toMatchObject({ [group]: [{ id: ids[1] }] });
      }

      const sorted = [...ids].sort();

      for (const [index, id] of sorted.entries()) {
        expect(await read(endpoint + 'sortBy=termDays&limit=1&offset=' + index)).toMatchObject({ [group]: [{ id }] });
      }

      expect(await read(endpoint + 'sortBy=constructor&limit=1')).toMatchObject({ [group]: [{ id: ids[0] }] });
      expect(await read(endpoint + 'minBalance=0&maxBalance=0')).toMatchObject({ [group]: [{ id: ids[2] }] });
      await send('masters/' + group + '/' + ids[2], { status: 'inactive' }, 'PATCH');
      expect(await read(endpoint + 'status=archived')).toMatchObject({ [group]: [{ id: ids[2] }] });
      expect(await read('masters?entity=' + group + '&q=44331')).toMatchObject({ [group]: [{ id: ids[1] }] });
    }

    expect(await read(customers + 'sortBy=balance&sortDir=desc&limit=1')).toMatchObject({
      totalCustomers: 3, totalOpenBalanceMinor: '190004', customers: [{ openBalanceMinor: '95002' }],
    });
    expect(await read(customers + 'q=CUST-1&limit=1&offset=50')).toMatchObject({
      totalCustomers: 1, totalOpenBalanceMinor: '95002', customers: [],
    });
    expect(await read(suppliers + 'sortBy=balance&sortDir=desc&limit=1')).toMatchObject({
      totalSuppliers: 3, totalPayablesMinor: '150005', suppliers: [{ id: supplierIds[1], balanceDueMinor: '90003' }],
    });
    expect(await read(suppliers + 'minBalance=600.02&maxBalance=600.02')).toMatchObject({
      totalSuppliers: 1, totalPayablesMinor: '60002', suppliers: [{ id: supplierIds[0] }],
    });

    const balances = await withTenantTx(db, org.id, tx => queryPartyBalancesAsOfTx(tx, org.id, 'supplier', date, [supplierIds[0] ?? '']));
    expect([...balances.values()]).toEqual([60002n]);

    session = { ...session, actorRole: 'clerk', isOrgAdmin: false, permissions: { suppliers: ['view'] } };
    expect(await read(suppliers + 'minBalance=800&sortBy=balance&sortDir=desc&limit=1')).toMatchObject({
      totalSuppliers: 3, totalPayablesMinor: '0', showBalance: false, suppliers: [{ id: supplierIds[0], balanceDueMinor: '0' }],
    });
    expect((await app.request('/api/sales/customers')).status).toBe(403);
    expect((await app.request('/api/masters/categories')).status).toBe(403);
    session = { ...session, permissions: { customers: ['view'] } };
    expect((await app.request('/api/purchases/suppliers')).status).toBe(403);
  });
});
