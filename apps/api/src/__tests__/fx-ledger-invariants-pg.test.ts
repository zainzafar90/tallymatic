import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { accountSections, accounts, createDb, journalEntries, journalLines, withTenantTx } from '@tallymatic/db';
import { todayIsoDate } from '../infra/tenant-context.js';
import { createAccount } from '../modules/ledger/accounts.service.js';
import { postJournalInTx } from '../modules/ledger/journal-writer.js';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { bootstrapTenantOrg } from '../modules/tenant/bootstrap-tenant.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tallymatic_admin@127.0.0.1:5435/tallymatic';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tallymatic_app:tallymatic_app_dev@127.0.0.1:5435/tallymatic';

describe.skipIf(!process.env.RUN_PG_TESTS)('Phase 0 Multi-Currency DB & Ledger Invariants (PG 17)', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('posts mixed-currency journals, enforces USD bank currency lock, and guards USD overdrafts', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const tenant = await bootstrapTenantOrg(adminDb, { name: `FxInv ${suffix}`, slug: `fxinv-${suffix}` });
    const orgId = tenant.org.id;
    const branchId = tenant.branch.id;
    const bankSectionId = await withTenantTx(appDb, orgId, async (tx) => {
      const [sec] = await tx
        .select({ id: accountSections.id })
        .from(accountSections)
        .where(and(eq(accountSections.organizationId, orgId), eq(accountSections.code, '2309')))
        .limit(1);

      if (!sec) {
        throw new Error('Bank section 2309 missing');
      }

      return sec.id;
    });
    const usdBank = await createAccount(appDb, {
      organizationId: orgId,
      sectionId: bankSectionId,
      code: '230910',
      name: 'HBL USD Account',
      currencyCode: 'USD',
      isBankOrCash: true,
      allowPaymentReceipt: true,
      allowOverdraft: false,
    });

    expect(usdBank.account.currencyCode).toBe('USD');

    /* 1. Mixed-currency journal: PKR Stock + USD AP */
    const mixed = await withTenantTx(appDb, orgId, async (tx) =>
      postJournalInTx(tx, {
        organizationId: orgId,
        branchId,
        voucherType: 'VI',
        entryDate: today,
        memo: 'Mixed-currency USD purchase',
        lines: [
          { accountCode: NOMINAL_CODES.STOCK, description: 'Imported panels', debitBaseMinor: 27_850_000n, creditBaseMinor: 0n },
          {
            accountCode: NOMINAL_CODES.TRADE_CREDITORS,
            description: 'Shenzhen supplier USD 1000',
            currencyCode: 'USD',
            exchangeRate: '278.50000000',
            debitTxnMinor: 0n,
            creditTxnMinor: 100_000n,
            debitBaseMinor: 0n,
            creditBaseMinor: 27_850_000n,
          },
        ],
      })
    );

    expect(mixed.id).toBeTruthy();

    /* 2. Reject PKR posting into USD-locked bank account */
    await expect(
      withTenantTx(appDb, orgId, async (tx) =>
        postJournalInTx(tx, {
          organizationId: orgId,
          branchId,
          voucherType: 'JN',
          entryDate: today,
          memo: 'Illegal PKR posting to USD bank',
          lines: [
            { accountCode: '230910', debitBaseMinor: 100_000n, creditBaseMinor: 0n },
            { accountCode: NOMINAL_CODES.GENERAL_RESERVES, debitBaseMinor: 0n, creditBaseMinor: 100_000n },
          ],
        })
      )
    ).rejects.toThrow(/only accepts USD postings/i);

    /* 3. Fund USD bank with USD 500 @ 275.00, then block USD 600 outflow */
    await withTenantTx(appDb, orgId, async (tx) =>
      postJournalInTx(tx, {
        organizationId: orgId,
        branchId,
        voucherType: 'TRI',
        entryDate: today,
        memo: 'Fund USD bank',
        lines: [
          { accountCode: '230910', currencyCode: 'USD', exchangeRate: '275.00000000', debitTxnMinor: 50_000n, creditTxnMinor: 0n, debitBaseMinor: 13_750_000n, creditBaseMinor: 0n },
          { accountCode: NOMINAL_CODES.GENERAL_RESERVES, debitBaseMinor: 0n, creditBaseMinor: 13_750_000n },
        ],
      })
    );

    await expect(
      withTenantTx(appDb, orgId, async (tx) =>
        postJournalInTx(tx, {
          organizationId: orgId,
          branchId,
          voucherType: 'VP',
          entryDate: today,
          memo: 'Overdraft USD bank',
          lines: [
            { accountCode: NOMINAL_CODES.TRADE_CREDITORS, currencyCode: 'USD', exchangeRate: '275.00000000', debitTxnMinor: 60_000n, creditTxnMinor: 0n, debitBaseMinor: 16_500_000n, creditBaseMinor: 0n },
            { accountCode: '230910', currencyCode: 'USD', exchangeRate: '275.00000000', debitTxnMinor: 0n, creditTxnMinor: 60_000n, debitBaseMinor: 0n, creditBaseMinor: 16_500_000n },
          ],
        })
      )
    ).rejects.toThrow(/Insufficient USD balance/i);

    /* 4. Base-only FXR carrying adjustment on USD bank preserves USD balance */
    await withTenantTx(appDb, orgId, async (tx) =>
      postJournalInTx(tx, {
        organizationId: orgId,
        branchId,
        voucherType: 'FXR',
        entryDate: today,
        memo: 'Month-end USD bank revaluation',
        lines: [
          { accountCode: '230910', currencyCode: 'USD', exchangeRate: '280.00000000', debitTxnMinor: 0n, creditTxnMinor: 0n, debitBaseMinor: 250_000n, creditBaseMinor: 0n },
          { accountCode: NOMINAL_CODES.FX_UNREALIZED_GAIN, debitBaseMinor: 0n, creditBaseMinor: 250_000n },
        ],
      })
    );

    /* 5. Direct SQL guard rejects base-currency line with rate != 1 */
    let triggerErr = '';

    try {
      await withTenantTx(appDb, orgId, async (tx) => {
        const [stockAcct] = await tx
          .select({ id: accounts.id })
          .from(accounts)
          .where(and(eq(accounts.organizationId, orgId), eq(accounts.code, NOMINAL_CODES.STOCK)))
          .limit(1);
        const [draft] = await tx
          .insert(journalEntries)
          .values({ organizationId: orgId, branchId, voucherType: 'JN', voucherNo: `BAD-${suffix}`, entryDate: today, status: 'draft' })
          .returning();

        if (!draft || !stockAcct) {
          throw new Error('Missing draft or stock account');
        }

        await tx.insert(journalLines).values({
          organizationId: orgId,
          journalEntryId: draft.id,
          lineNo: 1,
          accountId: stockAcct.id,
          currencyCode: 'PKR',
          exchangeRate: '278.50000000',
          debitTxnMinor: 100n,
          creditTxnMinor: 0n,
          debitBaseMinor: 100n,
          creditBaseMinor: 0n,
        });
      });
    } catch (err) {
      const cause = err instanceof Error && 'cause' in err ? err.cause : err;

      triggerErr = cause instanceof Error ? cause.message : String(cause);
    }

    expect(triggerErr).toMatch(/exchange_rate=1/i);
  });
});
