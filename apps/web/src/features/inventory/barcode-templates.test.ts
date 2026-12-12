import { describe, expect, it } from 'vitest';
import { barcodeLayout, barcodeTemplateSchema, barcodeTemplatesSchema, DEFAULT_BARCODE_SHEET, updateSmartSettingsSchema } from '@tezaccount/shared';

const sheet = { ...DEFAULT_BARCODE_SHEET, id: crypto.randomUUID(), name: 'Shelf' };

describe('Saved barcode layouts', () => {
  it('fits only complete labels and uses physical dimensions for roll paper', () => {
    expect(barcodeLayout(sheet)).toEqual({ pageWidth: 210, pageHeight: 297, rows: 6, perPage: 18 });
    expect(barcodeLayout({ ...sheet, page: 'letter', top: 30 })).toMatchObject({ rows: 5, perPage: 15 });
    expect(barcodeLayout({ ...sheet, page: 'roll', columns: 1, left: 0, top: 0, pitchX: 60, pitchY: 36 }))
      .toEqual({ pageWidth: 60, pageHeight: 36, rows: 1, perPage: 1 });
    expect(updateSmartSettingsSchema.parse({ preferences: { barcodeTemplates: [sheet] } }))
      .toEqual({ preferences: { barcodeTemplates: [sheet] } });
    expect(updateSmartSettingsSchema.parse({ preferences: {} })).toEqual({ preferences: {} });
  });

  it.each([
    { padding: 10 }, { height: 26 }, { width: 12 }, { pitchX: 59 }, { pitchY: 34 }, { page: 'roll' },
    { columns: 4 }, { columns: 1.5 }, { top: 275 }, { left: -1 }, { showBarcode: false, showText: false },
    { name: ' ' }, { id: 'bad' }, { showQr: true },
  ])('rejects unsafe or incomplete geometry and options %j', invalid => {
    expect(barcodeTemplateSchema.safeParse({ ...sheet, ...invalid }).success).toBe(false);
  });

  it('rejects duplicate, ambiguous and oversized lists', () => {
    expect(barcodeTemplatesSchema.safeParse([sheet, { ...sheet, name: 'Other' }]).success).toBe(false);
    expect(barcodeTemplatesSchema.safeParse([sheet, { ...sheet, id: crypto.randomUUID(), name: ' SHELF ' }]).success).toBe(false);
    expect(barcodeTemplatesSchema.safeParse(Array.from({ length: 21 }, (_, i) =>
      ({ ...sheet, id: crypto.randomUUID(), name: String(i) }))).success).toBe(false);
  });
});
