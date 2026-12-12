import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { accounts, journalEntries, lettersOfCredit, withTenantTx } from '@tezaccount/db';
import { db, shop, today } from './workflow-shop.fixture.js';

describe.skipIf(!process.env.RUN_PG_TESTS)('Letter of Credit chronology', () => {
  const cases = [
    ['settle', 'settledDate', { settlementRate: '271' }], ['cancel', 'cancelDate', { reason: 'Cancelled' }],
    ['fund-margin', 'date', { marginDepositMajor: '1' }], ['utilize', 'date', {}],
  ] as const;

  for (const [action, field, extra] of cases) {
    it('rejects ' + action + ' before opening without writes', async () => {
      const { orgId, supplierId, request, past } = await shop();
      const response = await request('manufacturing/lcs', {
        supplierId, lcNumber: 'LC-51', currencyCode: 'USD', amountMajor: '1.00',
        exchangeRate: '271', openDate: today, maturityDate: today,
      });
      const { lc } = await response.json() as { lc: { id: string } };
      const snapshot = () => withTenantTx(db, orgId, async tx => ({
        entries: await tx.select().from(journalEntries).orderBy(journalEntries.id), credits: await tx.select().from(lettersOfCredit),
      }));
      const before = await snapshot();
      const pending = await request('manufacturing/lcs/' + lc.id + '/' + action, { ...extra, [field]: past });

      expect(pending.status, await pending.clone().text()).toBe(400);
      expect(await pending.text()).toContain('LC_EVENT_DATE');
      expect(await snapshot()).toEqual(before);
    });
  }

  it('rejects settlement before utilization and replays same-day bank settlement once', async () => {
    const { supplierId, request, past } = await shop();
    const response = await request('manufacturing/lcs', {
      supplierId, lcNumber: 'LC-52', currencyCode: 'USD', amountMajor: '1.00',
      exchangeRate: '271', openDate: past, maturityDate: today,
    });
    const { lc } = await response.json() as { lc: { id: string } };
    const path = 'manufacturing/lcs/' + lc.id + '/';

    expect((await request(path + 'utilize', { date: today })).status).toBe(200);
    const settle = (settledDate: string) => request(path + 'settle', { settledDate, settlementRate: '271' }, 'pay-lc');
    const early = await settle(past);

    expect(await early.text()).toContain('LC_EVENT_DATE');
    const done = await settle(today);

    expect(done.status, await done.clone().text()).toBe(200);
    expect(await (await settle(today)).json()).toMatchObject({ replayed: true });
  });

  it('keeps the same LC reference through an opening deposit and rejects foreign-bank refunds', async () => {
    const { orgId, supplierId, request } = await shop();
    const response = await request('manufacturing/lcs', {
      supplierId, lcNumber: 'lc-53', currencyCode: 'USD', amountMajor: '1.00', marginDepositMajor: '10',
      exchangeRate: '271', openDate: today, maturityDate: today,
    });

    expect(response.status, await response.clone().text()).toBe(201);
    const { lc } = await response.json() as { lc: { id: string } };
    const [journal] = await withTenantTx(db, orgId, tx => tx.select().from(journalEntries).where(eq(journalEntries.voucherType, 'LC')));

    expect.soft(journal?.reference).toBe('LC-53');
    await withTenantTx(db, orgId, tx => tx.update(accounts).set({ currencyCode: 'USD' }).where(eq(accounts.code, NOMINAL_CODES.CURRENT_BANK)));
    const refund = await request('manufacturing/lcs/' + lc.id + '/cancel', { cancelDate: today, reason: 'Cancelled' });

    expect(refund.status, await refund.clone().text()).toBe(400);
    expect(await refund.text()).toContain('BANK_CURRENCY_MISMATCH');
    const remaining = await withTenantTx(db, orgId, tx => tx.select().from(lettersOfCredit));

    expect(remaining[0]?.status).toBe('margin_funded');
  });
});
