import type { DocumentTemplate } from '@tezaccount/shared';
import { cleanPdfUnicodeText } from '../pdf/pdf-bidi-text.helper.js';
import { A4_MARGIN, measureThermalHeight, renderPdfBuffer, THERMAL_80MM_W, type PdfDoc } from '../pdf/pdf-core.helper.js';
import { drawText, registerArabicFonts } from '../pdf/unicode-tabular-pdf.helper.js';

export type MasterCard = {
  organization: string;
  name: string;
  code: string;
  status: string;
} & ({ kind: 'Customer' | 'Supplier' } | { kind: 'Product'; sku: string | null; productType: string });

function lines(value: string, limit: number) {
  let remaining = cleanPdfUnicodeText(value, '-');
  const rows: string[] = [];

  while (remaining.length > limit) {
    const space = remaining.lastIndexOf(' ', limit);
    const at = space > limit * 0.75 ? space : limit;

    rows.push(remaining.slice(0, at));
    remaining = remaining.slice(at).trimStart();
  }

  return [...rows, remaining];
}

function drawCard(doc: PdfDoc, card: MasterCard, thermal: boolean) {
  registerArabicFonts(doc);
  const margin = thermal ? 9 : A4_MARGIN;
  const inset = thermal ? 9 : 24;
  const width = doc.page.width - 2 * margin;
  const inner = width - 2 * inset;
  const left = margin + inset;
  const ink = '#18181b';
  const accent = thermal ? ink : '#065f46';
  const bodySize = thermal ? 10 : 14;
  let top = margin + inset;

  function line(text: string, size: number, bold: boolean, color: string) {
    const h = size * 1.45;

    doc.fillColor(color);
    drawText(doc, text, { x: left, top, w: inner, h, size, bold, fit: true, align: 'left' });
    top += h;
  }

  function field(label: string, value: string) {
    top += inset * 0.6;
    line(label, thermal ? 8 : 10, false, thermal ? ink : '#52525b');

    for (const row of lines(value, thermal ? 30 : 60)) {
      line(row, bodySize, true, ink);
    }
  }

  doc.rect(margin, margin, width, thermal ? 2 : 4).fill(accent);
  drawText(doc, card.status.toUpperCase(), {
    x: left + inner * 0.65, top, w: inner * 0.35, h: bodySize * 1.45, size: thermal ? 8 : 11,
    bold: true, fit: true, align: 'right',
  });
  line(card.kind + ' card', bodySize, true, accent);
  top += inset * 0.6;

  for (const row of lines(card.name, thermal ? 24 : 37)) {
    line(row, thermal ? 13 : 23, true, ink);
  }

  field(card.kind === 'Product' ? 'Product code' : 'Account number', card.code);

  if (card.kind === 'Product') {
    field('Product type', card.productType.charAt(0).toUpperCase() + card.productType.slice(1));

    if (card.sku) {
      field('SKU', card.sku);
    }
  }

  top += inset;
  doc.moveTo(left, top).lineTo(left + inner, top).lineWidth(0.6).strokeColor(thermal ? ink : '#d4d4d8').stroke();
  top += inset * 0.6;

  for (const row of lines(card.organization, thermal ? 42 : 65)) {
    line(row, thermal ? 9 : 12, true, accent);
  }

  top += inset;
  doc.rect(margin, margin, width, top - margin).strokeColor(thermal ? ink : '#a1a1aa').stroke();

  return top;
}

export function renderMasterCard(card: MasterCard, template: DocumentTemplate) {
  const thermal = template === 'mini80mm';
  const draw = (doc: PdfDoc) => drawCard(doc, card, thermal);
  const size: 'A4' | [number, number] = thermal ? [THERMAL_80MM_W, measureThermalHeight(draw)] : 'A4';

  return renderPdfBuffer({ size, margin: 0 }, doc => {
    draw(doc);
  });
}
