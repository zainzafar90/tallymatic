import { z } from 'zod';

const dimensions = z.object({
  width: z.number().min(47).max(210),
  height: z.number().min(28).max(297),
  padding: z.number().min(1).max(20),
});

const template = dimensions.extend({
  id: z.string().uuid(),
  name: z.string().trim().min(1).max(64),
  page: z.enum(['a4', 'letter', 'roll']),
  columns: z.number().int().min(1).max(4),
  left: z.number().min(0).max(216),
  top: z.number().min(0).max(297),
  pitchX: z.number().positive().max(216),
  pitchY: z.number().positive().max(297),
  showBarcode: z.boolean(),
  showText: z.boolean(),
}).strict();

export type BarcodeTemplate = z.infer<typeof template>;

export const DEFAULT_BARCODE_SHEET: Omit<BarcodeTemplate, 'id' | 'name'> = {
  page: 'a4', width: 60, height: 36, padding: 2, columns: 3, left: 10, top: 10,
  pitchX: 65, pitchY: 43, showBarcode: true, showText: true,
};

export function barcodeLayout(t: BarcodeTemplate) {
  const { width, height, left, top, pitchX, pitchY, columns } = t;

  if (width - t.padding * 2 < 45 || height - t.padding * 2 < 26 || (!t.showBarcode && !t.showText)) {
    return null;
  }

  if (t.page === 'roll') {
    if (columns !== 1 || left || top || pitchX !== width || pitchY !== height) {
      return null;
    }

    return { pageWidth: width, pageHeight: height, rows: 1, perPage: 1 };
  }

  const pageWidth = t.page === 'a4' ? 210 : 215.9;
  const pageHeight = t.page === 'a4' ? 297 : 279.4;

  if (pitchX < width || pitchY < height || left + (columns - 1) * pitchX + width > pageWidth || top + height > pageHeight) {
    return null;
  }

  const rows = 1 + Math.floor((pageHeight - top - height) / pitchY);

  return { pageWidth, pageHeight, rows, perPage: columns * rows };
}

export const barcodeTemplateSchema = template.refine(t => Boolean(barcodeLayout(t)), 'Invalid barcode layout');

export const barcodeTemplatesSchema = z.array(barcodeTemplateSchema).max(20).refine(templates =>
  new Set(templates.map(t => t.id)).size === templates.length &&
  new Set(templates.map(t => t.name.toLowerCase())).size === templates.length,
'Barcode templates must have unique names and IDs');
