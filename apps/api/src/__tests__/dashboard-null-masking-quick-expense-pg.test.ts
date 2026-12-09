import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb, journalEntries, journalLines, withTenantTx } from '@tallymatic/db';
import { createApp } from '../app.js';
import { todayIsoDate, type ActorRole } from '../infra/tenant-context.js';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tallymatic_admin@127.0.0.1:5435/tallymatic';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tallymatic_app:tallymatic_app_dev@127.0.0.1:5435/tallymatic';

type App = ReturnType<typeof createApp>;

function post(app: App, path: string, body: unknown, key: string) {
  return app.request(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
    body: JSON.stringify(body),
  });
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Dashboard null masking and quick expense', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('returns null for hidden figures and posts one balanced expense that replays on retry', async () => {
    const sfx = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const { org } = await bootstrapTenantOrg(adminDb, { name: `Dash ${sfx}`, slug: `dash-${sfx}` });
    const ownerId = await ensureOrgOwnerUser(adminDb, org.id, `dash-${sfx}@tallymatic.pk`);
    let sess = {
      organizationId: org.id, actorId: ownerId, actorRole: 'owner' as ActorRole,
      canOverrideWarranty: true, isOrgAdmin: true, hideCostAndMargin: false,
      permissions: undefined as Record<string, string[]> | undefined,
    };
    const app = createApp({ db: appDb, adminDb, resolveSession: async () => sess });

    expect((await post(app, '/api/accounting/journals', {
      entryDate: today, reference: `CAP-${sfx.slice(-4)}`, memo: 'Opening cash',
      lines: [
        { accountCode: NOMINAL_CODES.CASH_ON_HAND, debitMajor: '50000', creditMajor: '0' },
        { accountCode: NOMINAL_CODES.OWNER_CAPITAL, debitMajor: '0', creditMajor: '50000' },
      ],
    }, `cap-${sfx}`)).status).toBe(201);

    const overview = (await (await app.request('/api/banking/overview')).json()) as {
      defaults: { cashAccountCode: string | null; generalExpenseCode: string | null };
    };

    expect(overview.defaults.cashAccountCode).toBe(NOMINAL_CODES.CASH_ON_HAND);
    expect(overview.defaults.generalExpenseCode).toBe(NOMINAL_CODES.OPERATING_EXPENSE);

    const expense = {
      docType: 'EP', voucherDate: today, bankAccountCode: NOMINAL_CODES.CASH_ON_HAND,
      offsetAccountCode: NOMINAL_CODES.OPERATING_EXPENSE, amountMajor: '1250.50', memo: 'Tea & Refreshment',
    };
    const first = await post(app, '/api/banking/vouchers', expense, `exp-${sfx}`);
    const retry = await post(app, '/api/banking/vouchers', expense, `exp-${sfx}`);
    const changed = await post(app, '/api/banking/vouchers', { ...expense, amountMajor: '9' }, `exp-${sfx}`);

    expect(first.status).toBe(201);
    expect(retry.status).toBe(201);
    expect(changed.status).toBe(409);
    expect(((await first.json()) as { replayed: boolean }).replayed).toBe(false);
    expect(((await retry.json()) as { replayed: boolean }).replayed).toBe(true);

    const posted = await withTenantTx(appDb, org.id, async (tx) => {
      const entries = await tx.select().from(journalEntries).where(eq(journalEntries.voucherType, 'EP'));
      const lines = await tx.select().from(journalLines).where(eq(journalLines.journalEntryId, entries[0]?.id ?? ''));

      return { entries, lines };
    });
    const debit = posted.lines.reduce((sum, l) => sum + l.debitBaseMinor, 0n);
    const credit = posted.lines.reduce((sum, l) => sum + l.creditBaseMinor, 0n);

    expect(posted.entries).toHaveLength(1);
    expect(posted.entries[0]?.status).toBe('posted');
    expect(debit).toBe(125050n);
    expect(credit).toBe(125050n);

    const ownerDash = (await (await app.request('/api/dashboard/overview?role=executive')).json()) as {
      kpis: { cashInHand: number | null; payablesOpenBills: number | null; netProfit: number | null; todaySalesCount: number };
    };

    expect(ownerDash.kpis.cashInHand).toBe(48749.5);
    expect(ownerDash.kpis.payablesOpenBills).toBe(0);
    expect(ownerDash.kpis.todaySalesCount).toBe(0);

    sess = { ...sess, actorRole: 'clerk', isOrgAdmin: false, hideCostAndMargin: true, permissions: { sales_invoices: ['view'] } };

    const masked = (await (await app.request('/api/dashboard/overview?role=executive')).json()) as {
      kpis: Record<string, number | null>;
    };

    for (const key of ['cashAndBank', 'cashInHand', 'payablesOpenBills', 'netCreditorsGl', 'stockValuation', 'netProfit', 'expenses', 'pendingPdcr', 'pendingPdcp']) {
      expect(masked.kpis[key], key).toBeNull();
    }

    expect(typeof masked.kpis.receivablesOpen).toBe('number');
  });
});
