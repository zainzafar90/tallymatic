import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { accounts, createDb } from '@tallymatic/db';
import { createApp } from '../app.js';
import { todayIsoDate, type ActorRole } from '../infra/tenant-context.js';
import { getBankAccountLedger } from '../modules/banking/bank-activity.query.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tallymatic_admin@127.0.0.1:5435/tallymatic';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tallymatic_app:tallymatic_app_dev@127.0.0.1:5435/tallymatic';

describe.skipIf(!process.env.RUN_PG_TESTS)('Read guards, khata totals past the end, SQL bank ledger paging', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('guards new list GETs, keeps khata totals at any offset and pages the bank ledger in SQL', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const { org } = await bootstrapTenantOrg(adminDb, { name: `Guard Lane ${suffix}`, slug: `gd-${suffix}` });
    const ownerId = await ensureOrgOwnerUser(adminDb, org.id, `gd-${suffix}@tallymatic.pk`);
    let sess = {
      organizationId: org.id, actorId: ownerId, actorRole: 'owner' as ActorRole, canOverrideWarranty: true,
      isOrgAdmin: true, permissions: undefined as Record<string, string[]> | undefined,
    };
    const app = createApp({ db: appDb, adminDb, resolveSession: async () => sess });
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

    await json(await send('POST', '/api/masters/business-units', { code: 'GEN', name: 'General', priorityRank: 1 }));
    const sup = await json<{ supplier: { id: string } }>(await send('POST', '/api/masters/suppliers', { businessName: 'Parts Co', termDays: 15 }));
    const prod = await json<{ product: { id: string } }>(await send('POST', '/api/masters/products', { code: `GD-${suffix.slice(-4)}`, name: 'Widget', purchaseCostMajor: '100', salePriceMajor: '1000' }));

    await json(await send('POST', '/api/purchases/bills', { supplierId: sup.supplier.id, billDate: today, lines: [{ productId: prod.product.id, qty: 50, unitCostMajor: '100', taxRatePct: 0 }] }, `gd-vi-${suffix}`));
    const cust = await json<{ customer: { id: string } }>(await send('POST', '/api/masters/customers', { businessName: 'Gamma Shop', termDays: 10 }));
    const inv = await json<{ invoiceId: string }>(await send('POST', '/api/sales/invoices', { customerId: cust.customer.id, invoiceDate: today, lines: [{ productId: prod.product.id, qty: 20, unitPriceMajor: '1000', taxRatePct: 0 }] }, `gd-si-${suffix}`));

    for (let i = 0; i < 12; i += 1) {
      await json(await send('POST', '/api/sales/tranches', {
        customerId: cust.customer.id, paymentDate: today, amountMajor: String(100 + i), paymentMode: 'cash', bankAccountCode: '230901',
        allocationMode: 'pro_rata', invoiceAllocations: [{ invoiceId: inv.invoiceId, amountMajor: String(100 + i) }],
      }, `gd-r-${i}-${suffix}`));
    }

    const paths = ['/api/inventory/warehouses', '/api/inventory/transfers', '/api/inventory/labels', `/api/khata/customers/${cust.customer.id}/timeline`];

    sess = { ...sess, isOrgAdmin: false, actorRole: 'clerk', permissions: {} };

    for (const path of paths) {
      expect((await send('GET', path)).status, path).toBe(403);
    }

    sess = { ...sess, permissions: { warehouses: ['view'], stock_transfers: ['view'], barcode_labels: ['view'], customers: ['view'] } };
    expect((await send('GET', `/api/khata/customers/${cust.customer.id}/timeline`)).status).toBe(403);
    sess = { ...sess, permissions: { warehouses: ['view'], stock_transfers: ['view'], barcode_labels: ['view'], customers: ['view'], sales_invoices: ['view'] } };

    for (const path of paths) {
      expect((await send('GET', path)).status, path).toBe(200);
    }

    sess = { ...sess, isOrgAdmin: true, actorRole: 'owner', permissions: undefined };
    const past = await json<{ totalCustomers: number; summary: { youWillGet: number }; customers: unknown[] }>(await send('GET', '/api/khata/overview?limit=5&offset=50&slim=1'));
    const first = await json<{ totalCustomers: number; summary: { youWillGet: number } }>(await send('GET', '/api/khata/overview?limit=5&offset=0&slim=1'));

    expect(past.customers).toHaveLength(0);
    expect(past.totalCustomers).toBe(first.totalCustomers);
    expect(past.summary.youWillGet).toBe(first.summary.youWillGet);
    expect(first.totalCustomers).toBe(1);

    const [cash] = await adminDb.select().from(accounts).where(and(eq(accounts.organizationId, org.id), eq(accounts.code, '230901')));
    const bankAccountId = cash?.id ?? '';
    const ledger = (limit: number, offset: number) => getBankAccountLedger(appDb, { organizationId: org.id, bankAccountId, limit, offset });
    const full = await ledger(500, 0);
    const pageA = await ledger(5, 0);
    const pageB = await ledger(5, 5);
    const pageC = await ledger(5, 10);
    const beyond = await ledger(5, 100);
    const cents = (n: number) => Math.round(n * 100);

    expect(full.totalRows).toBe(12);
    expect([pageA.rows.length, pageB.rows.length, pageC.rows.length, beyond.rows.length]).toEqual([5, 5, 2, 0]);

    for (const page of [pageA, pageB, pageC]) {
      const net = page.rows.reduce((acc, r) => acc + cents(r.moneyIn) - cents(r.moneyOut), 0);

      expect(page.totalRows).toBe(12);
      expect(cents(page.openingBalance) + net).toBe(cents(page.closingBalance));
      expect(page.rows.at(-1)?.runningBalance).toBe(page.closingBalance);
    }

    expect(pageA.closingBalance).toBe(full.endingBalance);
    expect(pageB.closingBalance).toBe(pageA.openingBalance);
    expect(pageC.openingBalance).toBe(0);
    expect(pageA.totalMoneyIn).toBe(full.totalMoneyIn);
    expect(beyond.truncated).toBe(true);
  });
});
