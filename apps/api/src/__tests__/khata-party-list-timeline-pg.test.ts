import { describe, expect, it } from 'vitest';
import { createDb } from '@tezaccount/db';
import { createApp } from '../app.js';
import { todayIsoDate } from '../infra/tenant-context.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tezaccount_admin@127.0.0.1:5435/tezaccount';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tezaccount_app:tezaccount_app_dev@127.0.0.1:5435/tezaccount';

interface KhataList {
  totalCustomers: number;
  summary: { youWillGet: number };
  customers: Array<{ id: string; businessName: string; openReceivable: number }>;
}

interface Timeline {
  closingBalance: number;
  rows: Array<{ voucherNo: string; docType: string; debit: number; credit: number; balance: number; balanceMinor: string }>;
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Khata party list ordering, search and timeline running balance', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('sorts biggest balance first before paging, hides zeros, searches phone, and keeps a running balance', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const { org } = await bootstrapTenantOrg(adminDb, { name: `Khata Lane ${suffix}`, slug: `kh-${suffix}` });
    const ownerId = await ensureOrgOwnerUser(adminDb, org.id, `kh-${suffix}@tezaccount.pk`);
    const app = createApp({
      db: appDb,
      adminDb,
      resolveSession: async () => ({ organizationId: org.id, actorId: ownerId, actorRole: 'owner', canOverrideWarranty: true, isOrgAdmin: true }),
    });
    const send = (method: 'GET' | 'POST', path: string, body?: unknown, key?: string) => {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };

      if (key) {
        headers['Idempotency-Key'] = key;
      }

      return app.request(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    };
    const json = async <T>(res: Response): Promise<T> => {
      expect(res.status, await res.clone().text()).toBeLessThan(300);

      return (await res.json()) as T;
    };

    expect((await send('POST', '/api/masters/business-units', { code: 'MOB', name: 'Mobiles', priorityRank: 1 })).status).toBe(201);
    const sup = await json<{ supplier: { id: string } }>(await send('POST', '/api/masters/suppliers', { businessName: 'Parts Co', termDays: 15 }));
    const prod = await json<{ product: { id: string } }>(await send('POST', '/api/masters/products', { code: `KH-${suffix.slice(-4)}`, name: 'Screen', purchaseCostMajor: '100', salePriceMajor: '1000' }));

    await json(await send('POST', '/api/purchases/bills', { supplierId: sup.supplier.id, billDate: today, lines: [{ productId: prod.product.id, qty: 50, unitCostMajor: '100', taxRatePct: 0 }] }, `kh-vi-${suffix}`));

    /* Account numbers ascend with creation, so the smallest balance is first by account number. */
    const names = ['Small Shop', 'Medium Shop', 'Big Shop', 'Paid Up Shop', 'Idle Shop'];
    const ids: Record<string, string> = {};

    for (const [i, name] of names.entries()) {
      const c = await json<{ customer: { id: string } }>(await send('POST', '/api/masters/customers', { businessName: name, termDays: 10, phone: `0300555000${i}` }));

      ids[name] = c.customer.id;
    }

    const invoice = async (name: string, qty: number, key: string) => {
      await json(await send('POST', '/api/sales/invoices', { customerId: ids[name], invoiceDate: today, lines: [{ productId: prod.product.id, qty, unitPriceMajor: '1000', taxRatePct: 0 }] }, key));
    };

    await invoice('Small Shop', 1, `kh-a-${suffix}`);
    await invoice('Medium Shop', 2, `kh-b-${suffix}`);
    await invoice('Big Shop', 3, `kh-c-${suffix}`);
    await invoice('Paid Up Shop', 1, `kh-d-${suffix}`);
    await json(await send('POST', '/api/sales/tranches', { customerId: ids['Paid Up Shop'], paymentDate: today, amountMajor: '1000', paymentMode: 'cash', bankAccountCode: '230901', allocationMode: 'pro_rata' }, `kh-r-${suffix}`));

    /* Sort and zero filter happen before the limit: page 1 of size 2 holds the two biggest. */
    const page1 = await json<KhataList>(await send('GET', '/api/khata/overview?limit=2&offset=0&slim=1'));

    expect(page1.customers.map((c) => c.businessName)).toEqual(['Big Shop', 'Medium Shop']);
    expect(page1.totalCustomers).toBe(3);
    expect(page1.summary.youWillGet).toBe(6000);

    const page2 = await json<KhataList>(await send('GET', '/api/khata/overview?limit=2&offset=2&slim=1'));

    expect(page2.customers.map((c) => c.businessName)).toEqual(['Small Shop']);

    const withZero = await json<KhataList>(await send('GET', '/api/khata/overview?limit=50&slim=1&showZero=1'));

    expect(withZero.totalCustomers).toBe(5);
    expect(withZero.summary.youWillGet).toBe(6000);
    expect(withZero.customers.slice(0, 3).map((c) => c.businessName)).toEqual(['Big Shop', 'Medium Shop', 'Small Shop']);

    /* Search by phone includes zero-balance parties and totals follow the filtered set. */
    const byPhone = await json<KhataList>(await send('GET', '/api/khata/overview?limit=50&slim=1&q=03005550003'));

    expect(byPhone.customers.map((c) => c.businessName)).toEqual(['Paid Up Shop']);
    expect(byPhone.totalCustomers).toBe(1);
    expect(byPhone.summary.youWillGet).toBe(0);

    const byName = await json<KhataList>(await send('GET', '/api/khata/overview?limit=50&slim=1&q=idle'));

    expect(byName.customers.map((c) => c.businessName)).toEqual(['Idle Shop']);

    /* Running balance: newest first, each row shows the balance after it. */
    await invoice('Paid Up Shop', 2, `kh-e-${suffix}`);

    const timeline = await json<Timeline>(await send('GET', `/api/khata/customers/${ids['Paid Up Shop']}/timeline`));

    expect(timeline.rows.map((r) => [r.docType, r.balance])).toEqual([['SI', 2000], ['SR', 0], ['SI', 1000]]);
    expect(timeline.rows.map((r) => r.balanceMinor)).toEqual(['200000', '0', '100000']);
    expect(timeline.closingBalance).toBe(2000);
    expect((await send('GET', '/api/khata/customers/not-a-uuid/timeline')).status).toBe(400);
  });
});
