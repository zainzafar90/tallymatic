import { describe, expect, it } from 'vitest';
import { createDb } from '@tezaccount/db';
import { createApp } from '../app.js';
import { loadApiConfig } from '../config/env.js';
import { todayIsoDate, type AuthenticatedContext } from '../infra/tenant-context.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';
import type { listSalesOrders } from '../modules/sales/sales-order.service.js';

describe.skipIf(!process.env.RUN_PG_TESTS)('Sales Order register', () => {
  it('pages filtered rows, totals and progress together and respects separate Sales Order, quotation, dispatch and invoice grants', async () => {
    const config = loadApiConfig();
    const adminDb = createDb(config.databaseAdminUrl);
    const db = createDb(config.databaseUrl);
    const slug = 'orders-' + crypto.randomUUID().slice(0, 12);
    const { org } = await bootstrapTenantOrg(adminDb, { name: 'Orders', slug });
    const actorId = await ensureOrgOwnerUser(adminDb, org.id, slug + '@example.test');
    let session: AuthenticatedContext = { actorId, organizationId: org.id, actorRole: 'owner', isOrgAdmin: true, canOverrideWarranty: true };
    const app = createApp({ db, adminDb, nodeEnv: 'test', resolveSession: async () => session });
    const post = async (path: string, body: object, field?: string) => {
      const response = await app.request('/api/' + path, {
        method: 'POST', body: JSON.stringify(body),
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
      });

      expect(response.status, await response.clone().text()).toBe(201);

      const data = await response.json() as Record<string, { id: string }>;

      return data[field ?? '']?.id ?? '';
    };
    const list = async (query = '') => {
      const response = await app.request('/api/sales/orders' + query);

      expect(response.status, await response.clone().text()).toBe(200);

      return await response.json() as Awaited<ReturnType<typeof listSalesOrders>>;
    };
    const date = todayIsoDate();
    const unit = await post('masters/business-units', { code: 'ORD', name: 'Orders', priorityRank: 1 }, 'businessUnit');
    const productId = await post('masters/products', {
      code: 'ORD-A', name: 'Battery', defaultBusinessUnitId: unit, salePriceMajor: '102.01', purchaseCostMajor: '44',
    }, 'product');
    const customerId = await post('masters/customers', { businessName: 'Dealer One', accountNumber: 'A9', mobile: '03004477123' }, 'customer');
    const other = await post('masters/customers', { businessName: 'Dealer Two', accountNumber: 'B1', phone: '44122' }, 'customer');
    const create = (customer: string, reference: string, qty: number, docType = 'SO') => post('sales/pipeline', {
      docType, customerId: customer, reference, docDate: date, notes: 'Collect ' + reference,
      lines: [{ productId, qty, unitPriceMajor: '102.01', taxPct: 0 }],
    }, 'document');

    await post('inventory/adjustments', { productId, date, direction: 'in', qty: 5, unitCostMajor: '44' });
    await create(customerId, 'EXT-Q', 1, 'SQ');

    const first = await create(customerId, 'EXT-A_1%', 1);
    const second = await create(customerId, 'EXT-B', 1);
    const third = await create(other, 'EXT-C', 2);
    const all = await list();

    expect(all).toMatchObject({ totalOrders: 3, totalMinor: '40804', totalQuotations: 1, dispatches: [] });
    expect(all.orders).toHaveLength(3);

    const number = all.orders.find(row => row.id === first)?.docNumber ?? '';
    const bounds = '?limit=1&dateFrom=' + date + '&dateTo=' + date + '&minAmount=102.01&maxAmount=102.01&documentStatus=approved&customerId=' + customerId;
    const sorted = [first, second].sort();

    expect(await list(bounds + '&sortBy=total')).toMatchObject({ totalOrders: 2, totalMinor: '20402', orders: [{ id: sorted[0] }] });
    expect(await list(bounds + '&sortBy=total&offset=1')).toMatchObject({ orders: [{ id: sorted[1] }] });
    expect(await list(bounds + '&sortBy=total&offset=5')).toMatchObject({ totalOrders: 2, totalMinor: '20402', orders: [] });
    expect(await list(bounds + '&sortBy=total&sortDir=desc')).toMatchObject({ orders: [{ id: sorted[1] }] });
    expect(await list('?customerIds=' + [customerId, other].join(',') + '&q=44122')).toMatchObject({ orders: [{ id: third }] });
    expect(await list('?q=Dealer%2003004477123')).toMatchObject({ totalOrders: 2 });
    expect(await list('?q=collect%20A9')).toMatchObject({ totalOrders: 2 });
    expect(await list('?q=' + encodeURIComponent(number.toLowerCase()))).toMatchObject({ orders: [{ id: first }] });
    expect(await list('?q=%25')).toMatchObject({ orders: [{ id: first }] });
    expect(await list('?docNo=ext-a_&numberFrom=' + number.toLowerCase() + '&numberTo=' + number)).toMatchObject({ orders: [{ id: first }] });
    expect(await list('?maxAmount=102.00')).toMatchObject({ totalOrders: 0, totalMinor: '0', orders: [] });
    expect((await list('?sortBy=constructor')).orders).toEqual(all.orders);

    for (const query of ['documentStatus=paid', 'dateFrom=2026-02-03&dateTo=2026-02-01', 'limit=501', 'minAmount=1.001', 'customerId=broken']) {
      expect((await app.request('/api/sales/orders?' + query)).status, query).toBe(400);
    }

    await post('sales/orders/' + first + '/dispatch', { docDate: date });

    const dispatched = await list('?documentStatus=dispatched');

    expect(dispatched.orders).toMatchObject([{
      id: first, ordered: '1', dispatched: '1', invoiced: '0', actions: { canDispatch: false, canInvoice: true },
    }]);
    expect(dispatched.dispatches).toHaveLength(1);
    expect((await list('?documentStatus=approved')).dispatches).toEqual([]);
    session = { ...session, isOrgAdmin: false, actorRole: 'clerk', permissions: { sales_orders: ['view'] } };

    const restricted = await list();

    expect(restricted.totalQuotations).toBeUndefined();
    expect(restricted.dispatches).toEqual([]);
    expect(restricted.canCreateOrder).toBe(false);
    expect(restricted.orders.every(row => !row.actions.canInvoice && !row.actions.canDispatch)).toBe(true);
    const noteId = dispatched.dispatches[0]?.id;

    session = { ...session, permissions: { sales_orders: ['view'], gdn: ['view', 'add'] } };
    expect((await list()).dispatches[0]?.canVoid).toBe(false);
    const denied = await app.request('/api/sales/orders/' + first + '/dispatch/' + noteId + '/void', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason: 'Not authorized' }),
    });

    expect(denied.status).toBe(403);
    session = { ...session, permissions: { sales_quotations: ['view'] } };
    expect((await app.request('/api/sales/orders?limit=1')).status).toBe(403);
  });
});
