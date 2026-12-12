import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { createDb } from '@tezaccount/db';
import { DEFAULT_BARCODE_SHEET, type BarcodeTemplate } from '@tezaccount/shared';
import { createApp } from '../app.js';
import { loadApiConfig } from '../config/env.js';
import { decodeCode128BModules } from '../modules/pdf/code128.helper.js';
import { db, shop, today } from './workflow-shop.fixture.js';

const endpoint = 'inventory/labels/pdf';
const roll: BarcodeTemplate = {
  ...DEFAULT_BARCODE_SHEET, id: crypto.randomUUID(), name: 'Roll', page: 'roll',
  width: 63.5, height: 38.1, left: 0, top: 0, columns: 1, pitchX: 63.5, pitchY: 38.1,
};

function firstPageBars(pdf: string) {
  const stream = pdf.match(/stream\n([\s\S]*?)\nendstream/)?.[1] ?? '';
  const content = inflateSync(Buffer.from(stream, 'latin1')).toString('latin1');

  return [...content.matchAll(/^([\d.]+) [\d.]+ ([\d.]+) [\d.]+ re$/gm)]
    .map(m => ({ x: Number(m[1]), w: Number(m[2]) }));
}

function scan(bars: ReturnType<typeof firstPageBars>) {
  const moduleWidth = Math.min(...bars.map(b => b.w));
  const modules = bars.flatMap(({ x, w }, i) => {
    const next = bars[i + 1];
    const bar = Math.round(w / moduleWidth);

    return next ? [bar, Math.round((next.x - x - w) / moduleWidth)] : [bar];
  });

  return decodeCode128BModules(modules);
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Barcode templates', () => {
  it('round-trips stored layouts and decodes actual printed bars, with one page per lot on rolls', async () => {
    const { request, line } = await shop();
    const other = await shop();
    const save = (barcodeTemplates: BarcodeTemplate[]) =>
      request('settings/smart', { preferences: { barcodeTemplates } }, crypto.randomUUID(), 'PUT');
    const pdf = async (suffix: string) => {
      const res = await request(endpoint + suffix);

      expect(res.status, res.status === 200 ? undefined : await res.clone().text()).toBe(200);

      return Buffer.from(await res.arrayBuffer()).toString('latin1');
    };

    expect((await request('inventory/adjustments', { direction: 'in', date: today, productId: line.productId, qty: 1 })).status).toBe(201);
    expect((await save([{ ...roll, columns: 2 }])).status).toBe(400);
    expect((await save([roll])).status).toBe(200);
    expect(await (await request('settings/smart')).json()).toMatchObject({ preferences: { barcodeTemplates: [roll] } });

    const selection = '?barcodeTemplate=' + roll.id;
    const printed = await pdf(selection);

    expect(printed.match(/\/MediaBox \[0 0 180 108\]/g)).toHaveLength(2);
    expect(scan(firstPageBars(printed))).toBe('SKU1');
    expect(await pdf('')).toContain('/MediaBox [0 0 595.28 841.89]');
    expect((await other.request(endpoint + selection)).status).toBe(404);
    expect((await request(endpoint + '?barcodeTemplate=bad')).status).toBe(400);
    expect((await save([{ ...roll, showBarcode: false }])).status).toBe(200);
    expect(firstPageBars(await pdf(selection))).toHaveLength(0);
    expect((await save([])).status).toBe(200);
    expect((await request(endpoint + selection)).status).toBe(404);
  });

  it('checks saved layout writes and PDF printing independently', async () => {
    const { orgId } = await shop();
    const permissions = { barcode_labels: ['view'] };
    const app = createApp({
      db, adminDb: createDb(loadApiConfig().databaseAdminUrl), nodeEnv: 'test',
      resolveSession: async () => ({
        organizationId: orgId, actorId: crypto.randomUUID(), actorRole: 'manager', canOverrideWarranty: false, permissions,
      }),
    });

    expect((await app.request('/api/' + endpoint)).status).toBe(403);
    permissions.barcode_labels.push('print');
    expect((await app.request('/api/' + endpoint)).status).toBe(200);
    expect((await app.request('/api/settings/smart', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ preferences: { barcodeTemplates: [roll] } }),
    })).status).toBe(403);
  });
});
