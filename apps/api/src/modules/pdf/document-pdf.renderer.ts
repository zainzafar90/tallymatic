import { formatDisplayDate, type DocumentTemplate } from '@tezaccount/shared';
import { cleanPdfUnicodeText, hasArabicScript } from './pdf-bidi-text.helper.js';
import { A4_MARGIN, THERMAL_80MM_W, measureThermalHeight, renderPdfBuffer, type OrgLetterhead, type PdfDoc, type TableCol } from './pdf-core.helper.js';
import { formatVoucherStatus } from './pdf-layout.helper.js';
import { drawText, registerArabicFonts } from './unicode-tabular-pdf.helper.js';

export interface PrintDocument {
  title: string;
  number: string;
  date: string;
  status: string;
  subject: string;
  details: Array<string | null>;
  columns: TableCol[];
  rows: string[][];
  totals: Array<[string, string]>;
  signatures: [string, string];
  notes?: string | null;
}

function wrap(doc: PdfDoc, value: string, width: number, size: number) {
  const text = cleanPdfUnicodeText(value);

  doc.font(hasArabicScript(text) ? 'naskh' : 'Helvetica').fontSize(size);
  const lines: string[] = [];
  let line = '';

  for (const word of text.split(/\s+/)) {
    const candidate = line ? line + ' ' + word : word;

    if (line && doc.widthOfString(candidate) > width) {
      lines.push(line);
      line = word;
    } else {
      line = candidate;
    }
  }

  lines.push(line);

  return lines;
}

function drawDocument(doc: PdfDoc, org: OrgLetterhead, input: PrintDocument, thermal: boolean) {
  registerArabicFonts(doc);
  const margin = thermal ? 10 : A4_MARGIN;
  const width = doc.page.width - margin * 2;
  const bottom = doc.page.height - margin;
  const warning = ['voided', 'cancelled', 'reversed', 'draft'].includes(input.status.toLowerCase());
  const status = formatVoucherStatus(input.status).toUpperCase();
  const date = formatDisplayDate(input.date, org.dateFormat);
  const lineHeight = thermal ? 12 : 14;
  let y = margin;
  let page = 0;

  function text(value: string, left: number, w: number, size: number, bold = false, right = false, offset = 0) {
    drawText(doc, value, { x: margin + left, top: y + offset, w, h: lineHeight, size, bold, fit: true, align: right ? 'right' : 'left' });
  }

  function heading() {
    page += 1;
    doc.rect(margin, y, width, 3).fill(warning ? '#be123c' : '#059669');
    y += 9;
    doc.fillColor('#18181b');
    text(org.name, 0, thermal ? width : width * 0.56, thermal ? 10 : 13, true);

    if (thermal) {
      y += lineHeight + 2;
      text(input.title, 0, width, 9, true);
    } else {
      text(input.title, width * 0.58, width * 0.42, 12, true, true);
    }

    y += lineHeight + 4;
    doc.fillColor('#52525b');
    text(input.number + '   /   ' + date, 0, width * 0.62, 8.5, true);
    doc.fillColor(warning ? '#be123c' : '#047857');
    text(status + '   /   ' + page, width * 0.63, width * 0.37, 8, true, true);
    y += lineHeight + 6;
    doc.fillColor('#18181b');
  }

  function header() {
    if (thermal) {
      return;
    }

    doc.rect(margin, y, width, 20).fill('#18181b').fillColor('#ffffff');
    let x = 0;

    for (const col of input.columns) {
      text(col.label.toUpperCase(), x + 6, col.width - 12, 7.5, true, col.align === 'right', 3);
      x += col.width;
    }

    y += 20;
  }

  function reserve(height: number, repeatHeader = false) {
    if (y + height > bottom) {
      doc.addPage();
      y = margin;
      heading();

      if (repeatHeader) {
        header();
      }
    }
  }

  function paragraph(value: string, size: number, bold = false) {
    for (const line of wrap(doc, value, width, size)) {
      reserve(lineHeight);
      text(line, 0, width, size, bold);
      y += lineHeight;
    }
  }

  heading();
  doc.fillColor('#52525b');

  for (const value of [org.legalName !== org.name && org.legalName, org.address, [org.phone, org.email].filter(Boolean).join('   |   ')]) {
    if (value) {
      paragraph(value, 8);
    }
  }

  y += 6;
  doc.fillColor('#18181b');
  paragraph(input.subject, thermal ? 9 : 10, true);

  for (const detail of input.details) {
    if (detail) {
      paragraph(detail, 8.5);
    }
  }

  y += 10;
  reserve(50);
  header();

  for (const [index, row] of input.rows.entries()) {
    if (thermal) {
      reserve(lineHeight * row.length + 10);
      doc.fillColor('#18181b');
      paragraph(row[0] ?? '-', 8.5, true);

      for (const [i, value] of row.entries()) {
        if (i && value && value !== '-') {
          paragraph(input.columns[i]?.label + '   ' + value, 8);
        }
      }

      y += 5;
      continue;
    }

    const cells = input.columns.map((col, i) => col.align === 'right' ? [row[i] ?? '-'] : wrap(doc, row[i] ?? '-', col.width - 12, 8.5));
    const height = Math.max(...cells.map(cell => cell.length)) * lineHeight + 8;

    reserve(height, true);

    if (index % 2) {
      doc.rect(margin, y, width, height).fill('#f4f4f5');
    }

    doc.fillColor('#18181b');
    let x = 0;

    input.columns.forEach((col, i) => {
      cells[i]?.forEach((line, j) => text(line, x + 6, col.width - 12, 8.5, i === 0, col.align === 'right', 4 + j * lineHeight));
      x += col.width;
    });
    y += height;
  }

  y += 6;
  reserve(input.totals.length * 20 + 50);

  for (const [label, amount] of input.totals) {
    doc.rect(margin, y, width, 20).fill('#ecfdf5').fillColor('#065f46');
    text(label, 6, width * 0.42, 9, true, false, 3);
    text(amount, width * 0.46, width * 0.54 - 6, 9, true, true, 3);
    y += 20;
  }

  y += 8;
  doc.fillColor('#52525b');

  if (input.notes) {
    paragraph(input.notes, 8);
  }

  reserve(42);
  y += 26;

  input.signatures.forEach((label, i) => {
    const x = i * width * 0.55;

    doc.moveTo(margin + x, y).lineTo(margin + x + width * 0.45, y).strokeColor('#a1a1aa').stroke();
    text(label, x, width * 0.45, 8);
  });

  return y + lineHeight;
}

export function renderDocumentPdf(org: OrgLetterhead, input: PrintDocument, template: DocumentTemplate) {
  const thermal = template === 'mini80mm';
  const draw = (doc: PdfDoc) => drawDocument(doc, org, input, thermal);
  const size: 'A4' | [number, number] = thermal ? [THERMAL_80MM_W, measureThermalHeight(draw)] : 'A4';

  return renderPdfBuffer({ size, margin: 0 }, doc => {
    draw(doc);
  });
}
