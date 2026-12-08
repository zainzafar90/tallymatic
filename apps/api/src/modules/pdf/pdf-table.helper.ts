import { A4_CONTENT_W, A4_MARGIN, safeText, type PdfDoc, type TableCol } from './pdf-core.helper.js';

function drawTableHeader(doc: PdfDoc, y: number, cols: TableCol[]): number {
  doc.rect(A4_MARGIN, y, A4_CONTENT_W, 20).fill('#18181b');
  let cx = A4_MARGIN + 5;

  doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(7.2);

  for (const col of cols) {
    doc.text(safeText(col.label.toUpperCase()), cx, y + 6, { width: col.width - 8, align: col.align ?? 'left', lineBreak: false, ellipsis: true });
    cx += col.width;
  }

  return y + 20;
}

function measureRowHeight(doc: PdfDoc, cols: TableCol[], row: string[], isSubRow: boolean): number {
  const fontSize = isSubRow ? 7.4 : 8;
  const minHeight = isSubRow ? 15 : 19;
  const verticalPad = isSubRow ? 6 : 9;
  let maxTextH = 0;

  doc.font('Helvetica').fontSize(fontSize);

  for (let cIdx = 0; cIdx < cols.length; cIdx += 1) {
    const col = cols[cIdx];
    const cellText = safeText(row[cIdx] ?? '');

    if (!col || !cellText) {
      continue;
    }

    const h = doc.heightOfString(cellText, { width: Math.max(12, col.width - 8) });

    if (h > maxTextH) {
      maxTextH = h;
    }
  }

  return Math.max(minHeight, Math.ceil(maxTextH) + verticalPad);
}

export function drawVectorTable(doc: PdfDoc, startY: number, cols: TableCol[], rows: string[][]): number {
  const left = A4_MARGIN;
  const maxY = doc.page.height - A4_MARGIN - 36;
  let y = drawTableHeader(doc, startY, cols);

  rows.forEach((row, rIdx) => {
    const isSubRow = row[0] === '' && row[1] === '' && Boolean(row[2]);
    const rowH = measureRowHeight(doc, cols, row, isSubRow);

    if (y + rowH > maxY) {
      doc.addPage();
      y = drawTableHeader(doc, A4_MARGIN, cols);
    }

    if (isSubRow) {
      doc.rect(left, y, A4_CONTENT_W, rowH).fill('#fafafa');
    } else if (rIdx % 2 === 1) {
      doc.rect(left, y, A4_CONTENT_W, rowH).fill('#f4f4f5');
    }

    let cx = left + 5;

    doc.fillColor(isSubRow ? '#52525b' : '#18181b').font('Helvetica').fontSize(isSubRow ? 7.4 : 8);
    cols.forEach((col, cIdx) => {
      const cellText = safeText(row[cIdx] ?? '');

      if (cellText) {
        doc.text(cellText, cx, y + (isSubRow ? 3 : 4.5), {
          width: Math.max(12, col.width - 8),
          align: col.align ?? 'left',
        });
      }

      cx += col.width;
    });
    doc.moveTo(left, y + rowH).lineTo(left + A4_CONTENT_W, y + rowH).lineWidth(0.35).strokeColor(isSubRow ? '#f4f4f5' : '#e4e4e7').stroke();
    y += rowH;
  });

  return y + 10;
}
