import { describe, expect, it } from 'vitest';
import { createDb } from '@tezaccount/db';
import { REPORT_ENGINES, REPORT_PRINT_PRESETS, updateSmartSettingsSchema } from '@tezaccount/shared';
import { createApp } from '../app.js';
import { loadApiConfig } from '../config/env.js';
import { tabularPageSize } from '../modules/pdf/tabular-page-size.js';
import { ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';
import { ensureDemoShopSeeded } from '../modules/tenant/seed-demo-shop.js';
import { inflatedPdfStreams } from './pdf-text.helper.js';

it('retains automatic sizing and patches a single report without changing its neighbours', () => {
  expect(tabularPageSize(6)).toEqual({ pageW: 595.28, pageH: 841.89 });
  expect(tabularPageSize(7, 'auto')).toEqual({ pageW: 841.89, pageH: 595.28 });
  expect(tabularPageSize(13, 'auto')).toEqual({ pageW: 1190.55, pageH: 841.89 });
  const patch = { preferences: { productsListPaper: 'a4Landscape' } };

  expect(updateSmartSettingsSchema.parse(patch)).toEqual(patch);
  expect(updateSmartSettingsSchema.safeParse({ preferences: { productsListPaper: 'mini80mm' } }).success).toBe(false);
});

describe.skipIf(!process.env.RUN_PG_TESTS)('Report PDF paper preferences', () => {
  it('prints the configured presets, isolates temporary overrides and retains plan checks', async () => {
    const config = loadApiConfig();
    const db = createDb(config.databaseUrl);
    const adminDb = createDb(config.databaseAdminUrl);
    const slug = 'report-paper-' + crypto.randomUUID().slice(0, 8);
    const { orgId } = await ensureDemoShopSeeded(adminDb, db, slug);
    const actorId = await ensureOrgOwnerUser(adminDb, orgId, slug + '@example.test');
    const app = createApp({
      db, adminDb,
      resolveSession: async () => ({ organizationId: orgId, actorId, actorRole: 'owner', isOrgAdmin: true, canOverrideWarranty: true }),
    });
    const send = (path: string, body: object, method = 'POST') => app.request('/api/' + path, {
      method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const preferences = Object.fromEntries(REPORT_PRINT_PRESETS.map(({ key }) => [key, 'a3Landscape']));

    expect((await send('settings/smart', { preferences }, 'PUT')).status).toBe(200);
    expect((await send('settings/smart', { preferences: { adjustmentDetailPaper: 'a4Portrait' } }, 'PUT')).status).toBe(200);
    for (const { variant } of REPORT_PRINT_PRESETS) {
      const engine = REPORT_ENGINES.find(item => item.presets.some(preset => preset.variant === variant));
      const preset = engine?.presets.find(item => item.variant === variant);
      const data = { engineId: engine?.id, presetName: preset?.label, format: 'pdf' };
      const response = await send('reports/export', data);

      expect(response.status, variant).toBe(200);
      expect(response.headers.get('content-type')).toBe('application/pdf');
      const pdf = Buffer.from(await response.arrayBuffer());
      const size = variant === 'adjustment_detail' ? '595.28 841.89' : '1190.55 841.89';

      expect(pdf.toString('latin1')).toContain('/MediaBox [0 0 ' + size + ']');
      expect(inflatedPdfStreams(pdf).join('')).toContain(preset?.label.replace(/[()]/g, '\\$&'));
    }

    const product = { engineId: 'inventory_valuation', presetName: 'Products List', format: 'pdf' };
    const override = await send('reports/export', { ...product, locale: 'roman', paper: 'a4Landscape' });

    expect(Buffer.from(await override.arrayBuffer()).toString('latin1')).toContain('/MediaBox [0 0 841.89 595.28]');
    expect((await send('reports/export', { ...product, paper: 'invalid' })).status).toBe(400);
    const original = await send('reports/export', product);

    expect(Buffer.from(await original.arrayBuffer()).toString('latin1')).toContain('/MediaBox [0 0 1190.55 841.89]');
    expect((await send('platform/plan', { planCode: 'starter', billingCycle: 'monthly' })).status).toBe(200);
    expect((await send('reports/export', { engineId: 'fixed_assets', format: 'pdf', paper: 'a4Portrait' })).status).toBe(403);
  });
});
