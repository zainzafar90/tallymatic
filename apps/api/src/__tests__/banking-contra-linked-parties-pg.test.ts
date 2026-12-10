import { count } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb, journalEntries, withTenantTx } from '@tezaccount/db';
import { createApp } from '../app.js';
import { todayIsoDate } from '../infra/tenant-context.js';
import { createCustomer } from '../modules/masters/customer-masters.service.js';
import { createSupplier } from '../modules/masters/supplier-masters.service.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tezaccount_admin@127.0.0.1:5435/tezaccount';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tezaccount_app:tezaccount_app_dev@127.0.0.1:5435/tezaccount';

describe.skipIf(!process.env.RUN_PG_TESTS)('Contra payment linked-party guard', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('rejects an unlinked customer and supplier with 400 and writes no journal', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const tenant = await bootstrapTenantOrg(adminDb, { name: `Contra ${suffix}`, slug: `cnt-${suffix}` });
    const ownerId = await ensureOrgOwnerUser(adminDb, tenant.org.id, `cnt-${suffix}@tezaccount.pk`);
    const { supplier } = await createSupplier(appDb, { organizationId: tenant.org.id, businessName: 'Unlinked Supplier', termDays: 0, isTaxFiler: false });
    const { customer } = await createCustomer(appDb, {
      organizationId: tenant.org.id,
      businessName: 'Unlinked Customer',
      termDays: 0,
      defaultDiscountPct: 0,
      isTaxFiler: false,
    });
    const app = createApp({
      db: appDb,
      adminDb,
      resolveSession: async () => ({ organizationId: tenant.org.id, actorId: ownerId, actorRole: 'owner', canOverrideWarranty: true }),
    });
    const countJournals = () =>
      withTenantTx(appDb, tenant.org.id, async (tx) => {
        const [row] = await tx.select({ n: count() }).from(journalEntries);

        return Number(row?.n ?? 0);
      });
    const before = await countJournals();

    const res = await app.request('/api/banking/contra', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `cnt-unlinked-${suffix}` },
      body: JSON.stringify({ contraDate: todayIsoDate(), customerId: customer.id, supplierId: supplier.id, amountMajor: '100.00' }),
    });
    const body = (await res.json()) as { code: string };

    expect(res.status).toBe(400);
    expect(body.code).toBe('CONTRA_PARTIES_NOT_LINKED');
    expect(await countJournals()).toBe(before);
  });
});
