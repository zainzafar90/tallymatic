import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb, customers, products, withTenantTx } from '@tallymatic/db';
import { addDaysIso } from '@tallymatic/accounting-core';
import { createApp } from '../app.js';
import { todayIsoDate } from '../infra/tenant-context.js';
import { ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';
import { ensureDemoShopSeeded } from '../modules/tenant/seed-demo-shop.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tallymatic_admin@127.0.0.1:5435/tallymatic';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tallymatic_app:tallymatic_app_dev@127.0.0.1:5435/tallymatic';

interface ContextPayload {
  lastRate: { unitPrice: number; invoiceNumber: string } | null;
  stockByLocation: Array<{ name: string; qty: number }>;
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Invoice line context: last rate and stock per location', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  async function bootstrap(tag: string) {
    const { orgId } = await ensureDemoShopSeeded(adminDb, appDb, tag);
    const ownerId = await ensureOrgOwnerUser(adminDb, orgId, `${tag}@tallymatic.pk`);
    const app = createApp({
      db: appDb,
      adminDb,
      resolveSession: async () => ({
        organizationId: orgId, actorId: ownerId, actorRole: 'owner', canOverrideWarranty: true, isOrgAdmin: true,
      }),
    });

    return { orgId, app };
  }

  it('returns the most recent rate for the customer and never leaks across tenants', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const a = await bootstrap(`ctx-a-${suffix}`);
    const b = await bootstrap(`ctx-b-${suffix}`);
    const [[cust], [prod]] = await Promise.all([
      withTenantTx(appDb, a.orgId, (tx) => tx.select().from(customers).limit(1)),
      withTenantTx(appDb, a.orgId, (tx) => tx.select().from(products).where(eq(products.productType, 'stock')).limit(1)),
    ]);
    const post = (invoiceDate: string, rate: number, key: string) =>
      a.app.request('/api/sales/invoices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
        body: JSON.stringify({ customerId: cust?.id, invoiceDate, dueDate: invoiceDate, lines: [{ productId: prod?.id, qty: 1, unitPriceMajor: rate, taxRatePct: 0 }] }),
      });
    const read = async (app: typeof a.app, customerId?: string) => {
      const qs = new URLSearchParams({ productId: prod?.id ?? '' });

      if (customerId) {
        qs.set('customerId', customerId);
      }

      const res = await app.request(`/api/sales/line-context?${qs.toString()}`);

      expect(res.status).toBe(200);

      return (await res.json()) as ContextPayload;
    };

    expect((await post(addDaysIso(today, -10), 111, `old-${suffix}`)).status).toBe(201);
    expect((await post(today, 222, `new-${suffix}`)).status).toBe(201);

    const own = await read(a.app, cust?.id);

    expect(own.lastRate?.unitPrice).toBe(222);
    expect(own.stockByLocation.length).toBeGreaterThan(0);
    expect(own.stockByLocation.every((s) => s.qty > 0)).toBe(true);

    const foreign = await read(b.app, cust?.id);

    expect(foreign.lastRate).toBeNull();
    expect(foreign.stockByLocation).toEqual([]);
  });
});
