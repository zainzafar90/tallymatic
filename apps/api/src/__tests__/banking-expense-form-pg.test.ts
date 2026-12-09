import { describe, expect, it } from 'vitest';
import { createDb } from '@tallymatic/db';
import { createApp } from '../app.js';
import type { ActorRole } from '../infra/tenant-context.js';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tallymatic_admin@127.0.0.1:5435/tallymatic';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tallymatic_app:tallymatic_app_dev@127.0.0.1:5435/tallymatic';

describe.skipIf(!process.env.RUN_PG_TESTS)('Banking expense form lookup', () => {
  it('serves add-only clerks without balances and rejects others', async () => {
    const sfx = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const adminDb = createDb(ADMIN_URL);
    const { org } = await bootstrapTenantOrg(adminDb, { name: `Exp ${sfx}`, slug: `exp-${sfx}` });
    const ownerId = await ensureOrgOwnerUser(adminDb, org.id, `exp-${sfx}@tallymatic.pk`);
    let sess = {
      organizationId: org.id, actorId: ownerId, actorRole: 'clerk' as ActorRole,
      canOverrideWarranty: false, isOrgAdmin: false, hideCostAndMargin: true,
      permissions: { expense_vouchers: ['add'] } as Record<string, string[]> | undefined,
    };
    const app = createApp({ db: createDb(APP_URL), adminDb, resolveSession: async () => sess });

    expect((await app.request('/api/banking/overview')).status).toBe(403);

    const res = await app.request('/api/banking/expense-form');
    const body = (await res.json()) as {
      paymentAccounts: Array<Record<string, unknown>>;
      expenseAccounts: Array<{ code: string; category: string }>;
      defaults: { cashAccountCode: string | null };
    };

    expect(res.status).toBe(200);
    expect(body.defaults.cashAccountCode).toBe(NOMINAL_CODES.CASH_ON_HAND);
    expect(body.paymentAccounts.length).toBeGreaterThan(0);
    expect(body.paymentAccounts.every((a) => Object.keys(a).sort().join() === 'code,name')).toBe(true);
    expect(body.expenseAccounts.every((a) => a.category === 'expense')).toBe(true);
    expect(JSON.stringify(body)).not.toMatch(/balance|iban/i);

    sess = { ...sess, permissions: { bank_accounts: ['view'] } };
    expect((await app.request('/api/banking/expense-form')).status).toBe(403);
  });
});
