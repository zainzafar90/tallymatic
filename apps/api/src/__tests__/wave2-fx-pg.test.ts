import { describe, expect, it } from 'vitest';
import { createDb } from '@tallymatic/db';
import { createApp } from '../app.js';
import { todayIsoDate } from '../infra/tenant-context.js';
import { getAccountingStatements } from '../modules/ledger/accounting.query.js';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tallymatic_admin@127.0.0.1:5435/tallymatic';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tallymatic_app:tallymatic_app_dev@127.0.0.1:5435/tallymatic';

function postJson(app: ReturnType<typeof createApp>, path: string, body: unknown) {
  return app.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Wave 2 Slice 2.3 — 148-Currency FX & Period-End Revaluation (FXR)', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('serves 148 currencies, upserts spot rates, posts balanced FXR revaluation gain, and ties Trial Balance', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const tenant = await bootstrapTenantOrg(adminDb, { name: `FxCo ${suffix}`, slug: `fx-${suffix}` });
    const ownerId = await ensureOrgOwnerUser(adminDb, tenant.org.id, `fx-${suffix}@tallymatic.pk`);
    const app = createApp({
      db: appDb,
      adminDb,
      resolveSession: async () => ({
        organizationId: tenant.org.id,
        actorId: ownerId,
        actorRole: 'owner',
        canOverrideWarranty: true,
      }),
    });

    const initial = (await (await app.request('/api/fx/overview')).json()) as {
      supportedCurrencyCount: number;
    };
    expect(initial.supportedCurrencyCount).toBe(148);

    expect(
      (await postJson(app, '/api/fx/rates', {
        currencyCode: 'USD',
        effectiveDate: today,
        rateToBase: 282.0,
        source: 'sbp',
      })).status
    ).toBe(201);

    /* Seed USD bank account with 1,000 USD @ 278.50 PKR = 278,500 PKR */
    expect(
      (await postJson(app, '/api/accounting/journals', {
        entryDate: today,
        memo: 'Initial USD 1,000 deposit @ 278.50',
        lines: [
          { accountCode: NOMINAL_CODES.CURRENT_BANK, debitMajor: 278500 },
          { accountCode: NOMINAL_CODES.GENERAL_RESERVES, creditMajor: 278500 },
        ],
      })).status
    ).toBe(201);

    const revalRes = await postJson(app, '/api/fx/revalue', {
      revaluationDate: today,
      accountCode: NOMINAL_CODES.CURRENT_BANK,
      currencyCode: 'USD',
      foreignBalanceMajor: 1000,
      closingRate: 282.0,
      notes: 'Month-end USD revaluation',
    });
    expect(revalRes.status).toBe(201);
    const { revaluation } = (await revalRes.json()) as {
      revaluation: { voucherNo: string; gainLossMinor: string; revaluedBaseMinor: string };
    };
    expect(revaluation.voucherNo.startsWith('FXR-')).toBe(true);
    expect(revaluation.gainLossMinor).toBe('350000');
    expect(revaluation.revaluedBaseMinor).toBe('28200000');

    const stmts = await getAccountingStatements(appDb, tenant.org.id, 'accrual');
    expect(stmts.trialBalance.isBalanced).toBe(true);
    const fxGainRow = stmts.trialBalance.rows.find((r) => r.accountCode === NOMINAL_CODES.FX_REALIZED_GAIN);
    expect(fxGainRow?.netCredit).toBe(3500);
    const bankRow = stmts.trialBalance.rows.find((r) => r.accountCode === NOMINAL_CODES.CURRENT_BANK);
    expect(bankRow?.netDebit).toBe(282000);
  });
});
