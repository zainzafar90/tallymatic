import {
  A4_CONTENT_W,
  A4_MARGIN,
  safeText,
  type OrgLetterhead,
  type PdfDoc,
  type TableCol,
} from './pdf-core.helper.js';

const STATUS_LABEL_MAP: Record<string, string> = {
  approved: 'Open',
  partially_paid: 'Partially Paid',
  paid: 'Paid',
  voided: 'Voided',
  draft: 'Draft',
  settled: 'Settled',
};

export function formatVoucherStatus(status: string): string {
  return STATUS_LABEL_MAP[status.toLowerCase()] ?? status.replace(/_/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase());
}

export function drawA4Letterhead(doc: PdfDoc, org: OrgLetterhead, docTitle: string, docNumber: string, subtitle?: string): number {
  const left = A4_MARGIN;
  const top = A4_MARGIN;

  doc.rect(left, top, A4_CONTENT_W, 4).fill('#059669');
  doc.fillColor('#09090b').font('Helvetica-Bold').fontSize(15).text(safeText(org.name, 'Tallymatic ERP'), left, top + 12, { width: 320 });

  let leftY = doc.y + 1;

  doc.font('Helvetica').fontSize(8.5).fillColor('#52525b');

  if (org.legalName && org.legalName !== org.name) {
    doc.text(safeText(org.legalName), left, leftY, { width: 320 });
    leftY = doc.y + 1;
  }

  if (org.address) {
    doc.text(safeText(org.address), left, leftY, { width: 320 });
    leftY = doc.y + 1;
  }

  const contactBits = [org.phone && `Tel: ${org.phone}`, org.email, org.ntn && `NTN: ${org.ntn}`, org.stn && `STRN: ${org.stn}`].filter(Boolean).join('  |  ');

  if (contactBits) {
    doc.text(safeText(contactBits), left, leftY, { width: 330 });
    leftY = doc.y + 1;
  }

  if (org.fiscalMode !== 'off') {
    const fbrLine = `FBR Digital Invoicing: ${org.fiscalMode.toUpperCase()}${org.fbrPosId ? ` (POS: ${org.fbrPosId})` : ''}`;

    doc.fillColor('#047857').font('Helvetica-Bold').fontSize(8).text(safeText(fbrLine), left, leftY + 2, { width: 330 });
    leftY = doc.y + 1;
  }

  doc.fillColor('#09090b').font('Helvetica-Bold').fontSize(14).text(safeText(docTitle), left + 335, top + 12, { width: A4_CONTENT_W - 335, align: 'right' });
  doc.fillColor('#059669').font('Courier-Bold').fontSize(10.5).text(safeText(docNumber), left + 335, doc.y + 2, { width: A4_CONTENT_W - 335, align: 'right' });

  if (subtitle) {
    doc.fillColor('#52525b').font('Helvetica').fontSize(8).text(safeText(subtitle), left + 335, doc.y + 2, { width: A4_CONTENT_W - 335, align: 'right' });
  }

  const ruleY = Math.max(leftY, doc.y) + 8;

  doc.moveTo(left, ruleY).lineTo(left + A4_CONTENT_W, ruleY).lineWidth(0.75).strokeColor('#d4d4d8').stroke();

  return ruleY + 10;
}

export function drawPartyAndMetaBox(doc: PdfDoc, startY: number, partyHeading: string, partyLines: string[], metaPairs: Array<[string, string]>): number {
  const left = A4_MARGIN;
  const leftW = 280;
  const metaX = left + 305;
  const keyW = 86;
  const valW = A4_CONTENT_W - 400;
  let leftH = 22;

  partyLines.forEach((line, idx) => {
    doc.font(idx === 0 ? 'Helvetica-Bold' : 'Helvetica').fontSize(idx === 0 ? 10 : 8.5);
    leftH += doc.heightOfString(safeText(line), { width: leftW }) + 3;
  });

  let rightH = 12;
  const metaHeights = metaPairs.map(([k, v]) => {
    const kh = doc.font('Helvetica').fontSize(8).heightOfString(safeText(k), { width: keyW });
    const vh = doc.font('Helvetica-Bold').fontSize(8.5).heightOfString(safeText(v), { width: valW });
    const h = Math.max(kh, vh, 11) + 3;

    rightH += h;

    return h;
  });

  const boxH = Math.max(leftH, rightH, 54) + 8;

  doc.roundedRect(left, startY, A4_CONTENT_W, boxH, 4).fillAndStroke('#fafafa', '#e4e4e7');
  doc.fillColor('#71717a').font('Helvetica-Bold').fontSize(7.5).text(safeText(partyHeading.toUpperCase()), left + 10, startY + 8);

  let py = startY + 20;

  partyLines.forEach((line, idx) => {
    const clean = safeText(line);
    const h = doc.fillColor(idx === 0 ? '#09090b' : '#3f3f46').font(idx === 0 ? 'Helvetica-Bold' : 'Helvetica').fontSize(idx === 0 ? 10 : 8.5).heightOfString(clean, { width: leftW });

    doc.text(clean, left + 10, py, { width: leftW });
    py += h + 3;
  });

  let my = startY + 10;

  metaPairs.forEach(([k, v], idx) => {
    doc.fillColor('#71717a').font('Helvetica').fontSize(8).text(safeText(k), metaX, my, { width: keyW });
    doc.fillColor('#09090b').font('Helvetica-Bold').fontSize(8.5).text(safeText(v), metaX + keyW + 4, my, { width: valW, align: 'right' });
    my += metaHeights[idx] ?? 13;
  });

  return startY + boxH + 12;
}

export function drawVectorTable(doc: PdfDoc, startY: number, cols: TableCol[], rows: string[][]): number {
  const left = A4_MARGIN;
  const maxY = doc.page.height - A4_MARGIN - 36;
  const drawHeader = (y: number) => {
    doc.rect(left, y, A4_CONTENT_W, 20).fill('#18181b');
    let cx = left + 5;

    doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(7.2);

    for (const col of cols) {
      doc.text(safeText(col.label.toUpperCase()), cx, y + 6, { width: col.width - 8, align: col.align ?? 'left', lineBreak: false, ellipsis: true });
      cx += col.width;
    }

    return y + 20;
  };

  let y = drawHeader(startY);

  rows.forEach((row, rIdx) => {
    const rowH = 18;

    if (y + rowH > maxY) {
      doc.addPage();
      y = drawHeader(A4_MARGIN);
    }

    if (rIdx % 2 === 1) {
      doc.rect(left, y, A4_CONTENT_W, rowH).fill('#f4f4f5');
    }

    let cx = left + 5;

    doc.fillColor('#18181b').font('Helvetica').fontSize(8);
    cols.forEach((col, cIdx) => {
      doc.text(safeText(row[cIdx] ?? ''), cx, y + 5, { width: col.width - 8, align: col.align ?? 'left', lineBreak: false, ellipsis: true });
      cx += col.width;
    });
    doc.moveTo(left, y + rowH).lineTo(left + A4_CONTENT_W, y + rowH).lineWidth(0.35).strokeColor('#e4e4e7').stroke();
    y += rowH;
  });

  return y + 10;
}

export function drawTotalsAndSignatures(
  doc: PdfDoc,
  startY: number,
  totals: Array<{ label: string; value: string; bold?: boolean; accent?: boolean }>,
  signatures: string[],
  note?: string
): void {
  const left = A4_MARGIN;
  const maxBottomY = doc.page.height - A4_MARGIN - 20;
  const cleanNote = note ? safeText(note) : '';
  const noteH = cleanNote ? doc.font('Helvetica').fontSize(8).heightOfString(cleanNote, { width: 270 }) : 0;
  const totalsH = totals.reduce((acc, row) => acc + (row.bold ? 19 : 15), 0);
  const blockH = Math.max(totalsH, noteH, 36) + 52;
  let y = startY;

  if (y + blockH > maxBottomY) {
    doc.addPage();
    y = A4_MARGIN;
  }

  if (cleanNote) {
    doc.fillColor('#52525b').font('Helvetica').fontSize(8).text(cleanNote, left, y, { width: 270 });
  }

  const boxX = left + A4_CONTENT_W - 220;
  let ty = y;

  for (const row of totals) {
    if (row.accent) {
      doc.rect(boxX - 4, ty - 2, 224, 18).fill('#ecfdf5');
    }

    doc.fillColor(row.accent ? '#065f46' : '#3f3f46').font(row.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(row.bold ? 9.5 : 8.5);
    doc.text(safeText(row.label), boxX, ty + 2, { width: 115, lineBreak: false, ellipsis: true });
    doc.text(safeText(row.value), boxX + 115, ty + 2, { width: 100, align: 'right', lineBreak: false });
    ty += row.bold ? 19 : 15;
  }

  const sigY = Math.max(ty, y + noteH + 8, y + 36) + 26;
  const sigW = A4_CONTENT_W / signatures.length;

  signatures.forEach((label, idx) => {
    const sx = left + idx * sigW;

    doc.moveTo(sx + 10, sigY).lineTo(sx + sigW - 20, sigY).lineWidth(0.6).strokeColor('#a1a1aa').stroke();
    doc.fillColor('#52525b').font('Helvetica').fontSize(8).text(safeText(label), sx + 10, sigY + 5, { width: sigW - 30, align: 'center', lineBreak: false, ellipsis: true });
  });

  doc.fillColor('#a1a1aa').font('Helvetica').fontSize(7).text('Generated by Tallymatic ERP | Immutable Double-Entry Ledger', left, doc.page.height - A4_MARGIN - 14, { width: A4_CONTENT_W, align: 'center', lineBreak: false });
}
