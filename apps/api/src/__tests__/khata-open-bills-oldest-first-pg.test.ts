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

interface KhataPayload {
  customers: Array<{ id: string; invoices: Array<{ id: string; invoiceDate: string; balanceDue: number }> }>;
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Khata open bills and Receive Payment settle oldest first', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('lists open bills oldest first and a default receipt settles the oldest bill', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const { orgId } = await ensureDemoShopSeeded(adminDb, appDb, `rcv-old-${suffix}`);
    const ownerId = await ensureOrgOwnerUser(adminDb, orgId, `rcv-old-${suffix}@tallymatic.pk`);
    const app = createApp({
      db: appDb,
      adminDb,
      resolveSession: async () => ({
        organizationId: orgId, actorId: ownerId, actorRole: 'owner', canOverrideWarranty: true, isOrgAdmin: true,
      }),
    });
    const [[cust], [prod]] = await Promise.all([
      withTenantTx(appDb, orgId, (tx) => tx.select().from(customers).limit(1)),
      withTenantTx(appDb, orgId, (tx) => tx.select().from(products).where(eq(products.productType, 'stock')).limit(1)),
    ]);
    const post = (invoiceDate: string, key: string) =>
      app.request('/api/sales/invoices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
        body: JSON.stringify({ customerId: cust?.id, invoiceDate, dueDate: invoiceDate, lines: [{ productId: prod?.id, qty: 1, unitPriceMajor: 100, taxRatePct: 0 }] }),
      });

    const newer = await post(today, `new-${suffix}`);
    const older = await post(addDaysIso(today, -20), `old-${suffix}`);

    expect(newer.status).toBe(201);
    expect(older.status).toBe(201);
    const olderId = ((await older.json()) as { invoiceId: string }).invoiceId;

    const read = async () =>
      (await (await app.request(`/api/khata/overview?slim=1&limit=1&customerId=${cust?.id}`)).json()) as KhataPayload;
    const before = (await read()).customers.find((c) => c.id === cust?.id);
    const open = (before?.invoices ?? []).filter((i) => i.balanceDue > 0);
    const dates = open.map((i) => i.invoiceDate);

    expect(open.length).toBeGreaterThanOrEqual(2);
    expect(dates).toEqual([...dates].sort());
    expect(open[0]?.id).toBe(olderId);

    const receipt = await app.request('/api/sales/tranches', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `rcv-${suffix}` },
      body: JSON.stringify({ customerId: cust?.id, paymentDate: today, amountMajor: String(open[0]?.balanceDue), paymentMode: 'cash' }),
    });

    expect(receipt.status).toBe(201);
    const after = (await read()).customers.find((c) => c.id === cust?.id);

    expect(after?.invoices.find((i) => i.id === olderId)?.balanceDue).toBe(0);
  });
});
