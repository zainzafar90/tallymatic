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

describe.skipIf(!process.env.RUN_PG_TESTS)('Fixed Assets, SLM/WDV Depreciation & Disposal', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('capitalizes an asset, runs idempotent monthly DEP, disposes with gain, blocks post-disposal edits, and ties TB', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const currentYm = today.slice(0, 7);
    const tenant = await bootstrapTenantOrg(adminDb, { name: `AssetCo ${suffix}`, slug: `fa-${suffix}` });
    const ownerId = await ensureOrgOwnerUser(adminDb, tenant.org.id, `fa-${suffix}@tallymatic.pk`);
    const app = createApp({
      db: appDb,
      adminDb,
      resolveSession: async () => ({
        organizationId: tenant.org.id,
        actorId: ownerId,
        actorRole: 'owner',
        canOverrideWarranty: true,
        isOrgAdmin: true,
      }),
    });

    /* Capitalize 120k SLM asset */
    const regRes = await postJson(app, '/api/fixed-assets', {
      assetCode: 'FA-LASER-01',
      name: 'Micro-Soldering Laser Rig',
      acquisitionDate: today,
      costMajor: 120000,
      salvageMajor: 20000,
      usefulLifeMonths: 10,
      depreciationMethod: 'slm',
      fundingAccountCode: NOMINAL_CODES.CURRENT_BANK,
      capitalizeInLedger: true,
    });
    expect(regRes.status).toBe(201);
    const { asset } = (await regRes.json()) as { asset: { id: string } };

    /* Month 1 SLM depreciation */
    const run1 = await postJson(app, '/api/fixed-assets/depreciation/run', { periodYm: currentYm, runDate: today });
    expect(run1.status).toBe(201);
    const body1 = (await run1.json()) as { processedCount: number; runs: Array<{ depreciation: number; nbvAfter: number }> };
    expect(body1.processedCount).toBe(1);
    expect(body1.runs[0]?.depreciation).toBe(10000);
    expect(body1.runs[0]?.nbvAfter).toBe(110000);

    /* Duplicate period run is idempotent */
    const runDup = await postJson(app, '/api/fixed-assets/depreciation/run', { periodYm: currentYm, runDate: today });
    expect(((await runDup.json()) as { processedCount: number }).processedCount).toBe(0);

    /* Dispose above NBV for 5k gain */
    const dispRes = await postJson(app, `/api/fixed-assets/${asset.id}/dispose`, {
      disposalDate: today,
      proceedsMajor: 115000,
    });
    expect(dispRes.status).toBe(200);
    const dispBody = (await dispRes.json()) as { asset: { status: string; gainLoss: number } };
    expect(dispBody.asset.status).toBe('disposed');
    expect(dispBody.asset.gainLoss).toBe(5000);

    /* Second disposal rejected by state machine */
    expect((await postJson(app, `/api/fixed-assets/${asset.id}/dispose`, { disposalDate: today, proceedsMajor: 1000 })).status).toBe(409);

    const stmts = await getAccountingStatements(appDb, tenant.org.id, 'accrual');
    expect(stmts.trialBalance.isBalanced).toBe(true);
    const gainRow = stmts.trialBalance.rows.find((r) => r.accountCode === NOMINAL_CODES.ASSET_DISPOSAL_GAIN);
    expect(gainRow?.netCredit).toBe(5000);
  });
});
