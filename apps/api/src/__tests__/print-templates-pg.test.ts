import { describe, expect, it } from 'vitest';
import { PRINT_STYLES, smartPreferencesSchema } from '@tezaccount/shared';
import { goodsReceiptFixture } from './goods-receipt.fixture.js';

const templates = Object.entries(PRINT_STYLES).flatMap(([type, styles]) => styles.map((style, index) => ({
  id: crypto.randomUUID(), name: 'Office ' + style, type, style, active: true, isDefault: index === 0,
})));
const first = { id: crypto.randomUUID(), type: 'VI', style: 'a4', name: 'Office', active: true, isDefault: true };

describe('Named print templates', () => {
  it('validates every supported document and style pairing in full Smart Settings', () => {
    expect(Object.keys(PRINT_STYLES)).toHaveLength(18);
    expect(smartPreferencesSchema.parse({ printTemplates: templates }).printTemplates).toEqual(templates);
    expect(smartPreferencesSchema.parse({}).printTemplates).toBeUndefined();
  });

  it.skipIf(!process.env.RUN_PG_TESTS)('stores isolated templates, preserves paper settings and rejects ambiguous defaults', async () => {
    const f = await goodsReceiptFixture();
    const other = await goodsReceiptFixture();
    const url = '/api/settings/smart';
    const save = (preferences: object, app = f.app) => app.request(url, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ preferences }),
    });

    expect((await save({ printTemplates: templates }, f.appFor({ org_profile: ['view'] }))).status).toBe(403);
    expect((await save({ defaultInvoiceTemplate: 'urdu', salesOrderTemplate: 'mini80mm' })).status).toBe(200);
    expect((await save({ printTemplates: templates })).status).toBe(200);
    expect((await save({ warnOnOversale: false })).status).toBe(200);
    const second = { ...first, id: crypto.randomUUID(), name: 'Counter' };

    for (const rows of [
      [first, second],
      [first, { ...second, isDefault: false, name: ' office ' }],
      [first, { ...second, isDefault: false, id: first.id }],
      [{ ...first, active: false }],
      [{ ...first, name: '   ' }],
      [{ ...first, name: 'one/two' }],
      [{ ...first, style: 'journal_fifo' }],
      [{ ...first, type: 'GRNPO', style: 'mini80mm' }],
      [{ ...first, type: 'GRNVI', style: 'mini80mm' }],
      [{ ...first, type: 'SI', style: 'delivery_note' }],
      [{ ...first, type: 'PRD', style: 'urdu' }],
      [{ ...first, type: 'SUP', style: 'delivery_note' }],
      [{ ...first, type: 'CUS', style: 'mini' }],
      [{ ...first, type: 'unknown' }],
    ]) {
      expect((await save({ printTemplates: rows })).status).toBe(400);
    }

    expect(await (await f.app.request(url)).json()).toMatchObject({
      preferences: { defaultInvoiceTemplate: 'urdu', salesOrderTemplate: 'mini80mm', printTemplates: templates, warnOnOversale: false },
    });
    expect(await (await other.app.request(url)).json()).not.toHaveProperty('preferences.printTemplates');
    const archived = { ...first, active: false, isDefault: false };

    expect((await save({ printTemplates: [archived] })).status).toBe(200);
    expect(await (await f.app.request(url)).json()).toMatchObject({
      preferences: { defaultInvoiceTemplate: 'urdu', salesOrderTemplate: 'mini80mm', printTemplates: [archived] },
    });
  });
});
