import { DEFAULT_BARCODE_SHEET } from '@tezaccount/shared';
import { describe, expect, it } from 'vitest';
import { shop } from './workflow-shop.fixture.js';

const url = 'settings/smart';
const print = { id: crypto.randomUUID(), type: 'SI', style: 'mini', name: 'Counter', active: true, isDefault: true };
const barcode = { ...DEFAULT_BARCODE_SHEET, id: crypto.randomUUID(), name: 'Shelf' };

async function settings() {
  const { request } = await shop();
  const save = (preferences: object, expectedTemplates?: object) =>
    request(url, { preferences, expectedTemplates }, crypto.randomUUID(), 'PUT');
  const read = async () => (await request(url)).json();

  return { save, read };
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Template list conflicts', () => {
  it('accepts only one concurrent first write and accepts the next revision from that winner', async () => {
    const { save, read } = await settings();
    const variants = [print, { ...print, name: 'Office', style: 'a4_en' }];
    const responses = await Promise.all(variants.map(row => save({ printTemplates: [row] }, { printTemplates: [] })));

    expect(responses.map(response => response.status).sort()).toEqual([200, 409]);
    const winner = variants[responses.findIndex(response => response.ok)];

    expect(await read()).toMatchObject({ preferences: { printTemplates: [winner] } });
    expect((await save({ printTemplates: [] }, { printTemplates: [winner] })).status).toBe(200);
    expect(await read()).toMatchObject({ preferences: { printTemplates: [] } });
  });

  it('checks only the supplied collection and rolls back a stale deletion with its entire settings patch', async () => {
    const { save, read } = await settings();
    const latest = { ...barcode, showText: false };

    expect((await save({ defaultInvoiceTemplate: 'urdu', barcodeTemplates: [barcode] })).status).toBe(200);
    expect((await save({ printTemplates: [print] }, { printTemplates: [] })).status).toBe(200);
    expect((await save({ barcodeTemplates: [latest] }, { barcodeTemplates: [barcode] })).status).toBe(200);
    const stale = await save({ barcodeTemplates: [], printTemplates: [], defaultInvoiceTemplate: 'mini' }, {
      barcodeTemplates: [barcode], printTemplates: [print],
    });

    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ ok: false, code: 'STALE_TEMPLATES' });
    expect((await save({ printTemplates: [] }, { printTemplates: [{ ...print, style: 'a4' }] })).status).toBe(400);
    expect(await read()).toMatchObject({
      preferences: { printTemplates: [print], barcodeTemplates: [latest], defaultInvoiceTemplate: 'urdu' },
    });
    expect((await save({ barcodeTemplates: [] })).status).toBe(200);
  });
});
