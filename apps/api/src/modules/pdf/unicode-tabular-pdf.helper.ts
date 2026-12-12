import { tabularColumns, tabularPageSize } from './tabular-page-size.js';
import type { ReportPaper } from '@tezaccount/shared';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { SheetColumn } from '../reports/ooxml-xlsx.js';
import { cleanPdfUnicodeText, toVisualPieces } from './pdf-bidi-text.helper.js';
import { renderPdfBuffer, type PdfDoc } from './pdf-core.helper.js';

const FONT_DIR = fileURLToPath(new URL('../../../assets/fonts/', import.meta.url));
const ARABIC_FONTS = { regular: `${FONT_DIR}NotoNaskhArabic-Regular.ttf`, bold: `${FONT_DIR}NotoNaskhArabic-Bold.ttf` };
const MARGIN = 32;
const FONT_SIZE = 7.5;
const ROW_H = 16;
const HEADER_H = 20;
const YIELD_EVERY_MS = 12;
/* explicit features force whole-run RTL shaping */
const WHOLE_RUN = { features: [] as PDFKit.Mixins.OpenTypeFeatures[] };

export interface UnicodeTablePdfInput {
  title: string;
  subtitle: string;
  summary: string;
  emptyText: string;
  pageLabel: (page: number) => string;
  columns: SheetColumn[];
  rows: Array<Record<string, string | number | null>>;
  rtl: boolean;
}

interface TextBox {
  x: number;
  top: number;
  w: number;
  h: number;
  size: number;
  bold?: boolean;
  fit?: boolean;
  align: 'left' | 'right';
}

export function assertArabicFontsBundled(): void {
  const missing = Object.values(ARABIC_FONTS).filter((path) => !existsSync(path));

  if (missing.length > 0) {
    throw new Error(`Bundled Arabic PDF fonts missing: ${missing.join(', ')}`);
  }
}

export function registerArabicFonts(doc: PdfDoc) {
  doc.registerFont('naskh', ARABIC_FONTS.regular);
  doc.registerFont('naskh-Bold', ARABIC_FONTS.bold);
}

export function drawText(doc: PdfDoc, raw: string, box: TextBox): void {
  const pieces = toVisualPieces(cleanPdfUnicodeText(raw, '-'));
  const fontFor = (arabic: boolean) => `${arabic ? 'naskh' : 'Helvetica'}${box.bold ? '-Bold' : ''}`;
  const opts = (arabic: boolean) => (arabic ? WHOLE_RUN : {});
  const natural = pieces.map((p) => doc.font(fontFor(p.arabic)).fontSize(box.size).widthOfString(p.text, opts(p.arabic)));
  const naturalTotal = natural.reduce((sum, w) => sum + w, 0);
  const scale = box.fit && naturalTotal > box.w ? box.w / naturalTotal : 1;
  const size = box.size * scale;
  const baseline = box.top + box.h / 2 + size * 0.35;
  let x = box.align === 'right' ? box.x + box.w - naturalTotal * scale : box.x;

  doc.save().rect(box.x, box.top, box.w, box.h).clip();
  pieces.forEach((piece, i) => {
    doc.font(fontFor(piece.arabic)).fontSize(size).text(piece.text, x, baseline, { ...opts(piece.arabic), lineBreak: false, baseline: 'alphabetic' });
    x += (natural[i] ?? 0) * scale;
  });
  doc.restore();
}

async function yieldToEventLoop(doc: PdfDoc): Promise<void> {
  await new Promise((resolve) => setImmediate(resolve));

  if (doc.destroyed) {
    throw new Error('Localized PDF rendering aborted: document exceeded safe limits');
  }
}

async function drawTable(doc: PdfDoc, input: UnicodeTablePdfInput, pageW: number, pageH: number): Promise<void> {
  const contentW = pageW - MARGIN * 2;
  const cols = tabularColumns(input.columns, contentW);
  const start = input.rtl ? 'right' : 'left';
  const end = input.rtl ? 'left' : 'right';
  const cellBox = (col: typeof cols[number], top: number, h: number, bold = false): TextBox => ({
    x: MARGIN + (input.rtl ? contentW - col.offset - col.width : col.offset) + 4, top,
    w: col.width - 8, h, size: FONT_SIZE, bold, fit: bold || col.fit, align: col.type === 'number' ? end : start,
  });
  let page = 1;
  let y = 28;
  let sliceStart = performance.now();

  const footer = () => {
    drawText(doc, input.pageLabel(page), { x: MARGIN, top: pageH - 28, w: contentW, h: 12, size: FONT_SIZE, align: end });
  };

  const header = () => {
    doc.rect(MARGIN, y, contentW, HEADER_H).fill('#f4f4f5').fillColor('#27272a');
    cols.forEach(col => drawText(doc, col.label || col.key, cellBox(col, y, HEADER_H, true)));
    y += HEADER_H + 2;
  };

  doc.fillColor('#09090b');
  drawText(doc, input.title, { x: MARGIN, top: y, w: contentW, h: 18, size: 13, bold: true, align: start });
  doc.fillColor('#52525b');
  drawText(doc, input.subtitle, { x: MARGIN, top: y + 18, w: contentW, h: 12, size: 8.5, align: start });
  y += 38;

  if (input.summary) {
    doc.rect(MARGIN, y, contentW, 18).fill('#ecfdf5').fillColor('#065f46');
    drawText(doc, input.summary, { x: MARGIN + 6, top: y, w: contentW - 12, h: 18, size: 8, bold: true, align: start });
    y += 24;
  }

  header();

  if (input.rows.length === 0) {
    doc.fillColor('#71717a');
    drawText(doc, input.emptyText, { x: MARGIN, top: y, w: contentW, h: ROW_H, size: 9, align: start });
  }

  for (const [rIdx, row] of input.rows.entries()) {
    if (performance.now() - sliceStart > YIELD_EVERY_MS) {
      await yieldToEventLoop(doc);
      sliceStart = performance.now();
    }

    if (y + ROW_H > pageH - 42) {
      footer();
      doc.addPage({ size: [pageW, pageH], margin: 0 });
      page += 1;
      y = 28;
      header();
    }

    if (rIdx % 2 === 1) {
      doc.rect(MARGIN, y, contentW, ROW_H).fill('#fafafa');
    }

    doc.fillColor('#18181b');
    cols.forEach(col => drawText(doc, String(row[col.key] ?? '-'), cellBox(col, y, ROW_H)));
    y += ROW_H;
  }

  footer();
}

export function renderUnicodeTabularPdfBuffer(input: UnicodeTablePdfInput, paper?: ReportPaper): Promise<Buffer> {
  assertArabicFontsBundled();

  const { pageW, pageH } = tabularPageSize(input.columns.length, paper);

  return renderPdfBuffer({ size: [pageW, pageH], margin: 0 }, async (doc) => {
    registerArabicFonts(doc);
    await drawTable(doc, input, pageW, pageH);
  });
}
