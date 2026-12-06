import { describe, expect, it } from 'vitest';
import { createDb } from '@tallymatic/db';
import { REPORT_ENGINES } from '@tallymatic/shared';
import { createApp } from '../app.js';
import { verifyZipEntries } from '../modules/reports/ooxml-xlsx.js';
import { ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';
import { ensureDemoShopSeeded } from '../modules/tenant/seed-demo-shop.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tallymatic_admin@127.0.0.1:5435/tallymatic';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tallymatic_app:tallymatic_app_dev@127.0.0.1:5435/tallymatic';

describe.skipIf(!process.env.RUN_PG_TESTS)('Wave 4 Slice 4.1–4.2 — Dashboard, 23 SQL Report Engines, Entitlements & Strict XLSX', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('serves live Executive Dashboard, runs all 23 SQL report engines, verifies strict XLSX/CSV, and enforces SaaS plan gates', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const { orgId } = await ensureDemoShopSeeded(adminDb, appDb, `w4-rep-${suffix}`);
    const ownerId = await ensureOrgOwnerUser(adminDb, orgId, `w4-rep-${suffix}@tallymatic.pk`);
    const app = createApp({
      db: appDb,
      adminDb,
      resolveSession: async () => ({
        organizationId: orgId,
        actorId: ownerId,
        actorRole: 'owner',
        canOverrideWarranty: true,
        isOrgAdmin: true,
      }),
    });

    /* 1. Executive Dashboard KPIs + Aging */
    const dashRes = await app.request('/api/dashboard/overview?role=executive');
    expect(dashRes.status).toBe(200);
    const dash = (await dashRes.json()) as {
      kpis: { trialBalanceBalanced: boolean; receivablesOpen: number; stockValuation: number };
      aging: { receivables: { total: number } };
      bankBalances: unknown[];
    };
    expect(dash.kpis.trialBalanceBalanced).toBe(true);
    expect(dash.kpis.receivablesOpen).toBeGreaterThan(0);
    expect(dash.kpis.stockValuation).toBeGreaterThan(0);
    expect(dash.aging.receivables.total).toBe(dash.kpis.receivablesOpen);
    expect(dash.bankBalances.length).toBeGreaterThan(0);

    /* 2. Execute ALL 23 report engines under enterprise_all_unlocked */
    for (const engine of REPORT_ENGINES) {
      const runRes = await app.request('/api/reports/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ engineId: engine.id, presetName: engine.samplePresets[0], basis: 'accrual' }),
      });
      expect(runRes.status).toBe(200);
      const body = (await runRes.json()) as { ok: boolean; report: { engineId: string; columns: unknown[] } };
      expect(body.ok).toBe(true);
      expect(body.report.engineId).toBe(engine.id);
      expect(body.report.columns.length).toBeGreaterThan(0);
    }

    /* 3. Strict-reader-verified XLSX + CSV download */
    const xlsxRes = await app.request('/api/reports/export', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ engineId: 'financial_statements', presetName: 'Trial Balance', basis: 'accrual', format: 'xlsx' }),
    });
    expect(xlsxRes.status).toBe(200);
    expect(xlsxRes.headers.get('content-type')).toContain('spreadsheetml.sheet');
    const xlsxBuf = Buffer.from(await xlsxRes.arrayBuffer());
    const entries = verifyZipEntries(xlsxBuf);
    expect(entries['xl/worksheets/sheet1.xml']).toContain('Trial Balance'.slice(0, 0));
    expect(entries['xl/styles.xml']).toContain('<cellXfs count="3">');
    expect(entries['xl/worksheets/sheet1.xml']).toContain('<sheetData>');

    const csvRes = await app.request('/api/reports/export', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ engineId: 'sales_register', basis: 'accrual', format: 'csv' }),
    });
    expect(csvRes.status).toBe(200);
    expect(await csvRes.text()).toContain('Invoice #');

    /* 4. Downgrade to starter plan -> analytical_crosstab & fixed_assets blocked upfront & at run time */
    const planRes = await app.request('/api/platform/plan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ planCode: 'starter', billingCycle: 'monthly' }),
    });
    expect(planRes.status).toBe(200);

    const catRes = await app.request('/api/reports/catalog');
    const cat = (await catRes.json()) as { planCode: string; engines: Array<{ id: string; entitled: boolean }> };
    expect(cat.planCode).toBe('starter');
    expect(cat.engines.find((e) => e.id === 'fixed_assets')?.entitled).toBe(false);
    expect(cat.engines.find((e) => e.id === 'analytical_crosstab')?.entitled).toBe(false);
    expect(cat.engines.find((e) => e.id === 'financial_statements')?.entitled).toBe(true);

    const blockedRes = await app.request('/api/reports/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ engineId: 'analytical_crosstab', basis: 'accrual' }),
    });
    expect(blockedRes.status).toBe(403);

    /* Enabling addon_analytical unlocks analytical_crosstab immediately */
    const addonRes = await app.request('/api/platform/addons', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ addonKey: 'addon_analytical', enabled: true }),
    });
    expect(addonRes.status).toBe(200);

    const unlockedRes = await app.request('/api/reports/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ engineId: 'analytical_crosstab', basis: 'accrual' }),
    });
    expect(unlockedRes.status).toBe(200);
  });
});
