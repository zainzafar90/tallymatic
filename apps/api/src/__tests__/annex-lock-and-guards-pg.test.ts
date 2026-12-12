import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb } from '@tezaccount/db';
import { createApp } from '../app.js';
import { todayIsoDate } from '../infra/tenant-context.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tezaccount_admin@127.0.0.1:5435/tezaccount';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tezaccount_app:tezaccount_app_dev@127.0.0.1:5435/tezaccount';
const PERIOD = 'fromDate=2020-01-01&toDate=2099-12-31';
const H1 = 'Annexure H1 — All Products Stock Statement (IRIS)';
const J = 'Annexure J — Finished Products Stock Statement (IRIS)';

function postJson(app: ReturnType<typeof createApp>, path: string, body: unknown, key?: string) {
  return app.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(key ? { 'Idempotency-Key': key } : {}) },
    body: JSON.stringify(body),
  });
}

async function errorCode(res: Response): Promise<string | undefined> {
  return ((await res.json()) as { code?: string }).code;
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Opening import lock and annex guards', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  async function setup(label: string) {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const tenant = await bootstrapTenantOrg(adminDb, { name: `${label} ${suffix}`, slug: `${label}-${suffix}` });
    const ownerId = await ensureOrgOwnerUser(adminDb, tenant.org.id, `${label}-${suffix}@tezaccount.pk`);
    const app = createApp({
      db: appDb,
      adminDb,
      resolveSession: async () => ({ organizationId: tenant.org.id, actorId: ownerId, actorRole: 'owner', canOverrideWarranty: true }),
    });

    return { app, orgId: tenant.org.id, suffix };
  }

  it('lets exactly one of two parallel opening imports through', async () => {
    const { app, orgId, suffix } = await setup('lock');
    const body = { entityType: 'opening_balances', entryDate: todayIsoDate(), csvText: 'accountCode,debit,credit\n230901,500,0\n310201,0,500' };
    const results = await Promise.all([
      postJson(app, '/api/platform/import', body, `a-${suffix}`),
      postJson(app, '/api/platform/import', body, `b-${suffix}`),
    ]);

    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);

    const rows = await adminDb.execute<{ n: number }>(
      sql`SELECT count(*)::int AS n FROM journal_entries WHERE organization_id = ${orgId} AND memo LIKE 'Opening Balance Import%'`
    );

    expect(rows.rows[0]?.n).toBe(1);
  });

  it('blocks annexes without period or registration on tax and report routes', async () => {
    const { app, orgId } = await setup('annex');
    const run = (presetName: string, withPeriod = true) =>
      postJson(app, '/api/reports/run', {
        engineId: 'tax_compliance',
        presetName,
        ...(withPeriod ? { fromDate: '2020-01-01', toDate: '2099-12-31' } : {}),
      });
    const noPeriod = await run(H1, false);

    expect(noPeriod.status).toBe(400);
    expect(await errorCode(noPeriod)).toBe('ANNEX_PERIOD_REQUIRED');

    const h1Tax = await app.request(`/api/tax/iris/annex-h1?${PERIOD}`);
    const h1Report = await run(H1);

    expect([h1Tax.status, h1Report.status]).toEqual([400, 400]);
    expect([await errorCode(h1Tax), await errorCode(h1Report)]).toEqual(['ANNEX_STRN_REQUIRED', 'ANNEX_STRN_REQUIRED']);

    const jTax = await app.request(`/api/tax/iris/annex-j?${PERIOD}`);
    const jReport = await run(J);

    expect([jTax.status, jReport.status]).toEqual([400, 400]);
    expect([await errorCode(jTax), await errorCode(jReport)]).toEqual(['ANNEX_NTN_REQUIRED', 'ANNEX_NTN_REQUIRED']);

    await adminDb.execute(sql`UPDATE organizations SET ntn = '1234567-8', stn = '1234567890123' WHERE id = ${orgId}`);

    expect((await app.request(`/api/tax/iris/annex-h1?${PERIOD}`)).status).toBe(200);
    expect((await run(H1)).status).toBe(200);
    for (const name of [J, 'Supplier Purchases & Input Tax']) {
      const result = await run(name);

      expect(result.status).toBe(200);
      expect(await result.json()).toMatchObject({
        report: { presetName: 'Supplier Purchases & Input Tax', columns: expect.arrayContaining([expect.objectContaining({ key: 'supplierName' })]) },
      });
    }
  });
});
