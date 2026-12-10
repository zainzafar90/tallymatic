import { eq } from 'drizzle-orm';
import { organizations, withTenantTx, type TezAccountDb } from '@tezaccount/db';
import { encodeCode128B } from '../pdf/code128.helper.js';
import { formatMoney, renderPdfBuffer, safeText } from '../pdf/pdf-core.helper.js';
import { listLabelLots } from './inventory-labels.query.js';

function drawCode128Barcode(doc: PDFKit.PDFDocument, rawCode: string, x: number, y: number, width: number, height: number): string {
  const encoded = encodeCode128B(rawCode);
  const moduleW = width / encoded.totalModules;
  let cursor = x + encoded.quietZone * moduleW;

  doc.fillColor('#09090b');

  for (let i = 0; i < encoded.modules.length; i += 1) {
    const w = (encoded.modules[i] ?? 0) * moduleW;

    if (i % 2 === 0 && w > 0) {
      doc.rect(cursor, y, w, height).fill();
    }

    cursor += w;
  }

  return encoded.text;
}

export async function renderShelfLabelsPdf(db: TezAccountDb, organizationId: string): Promise<Buffer> {
  const [lots, orgRow] = await Promise.all([
    listLabelLots(db, organizationId),
    withTenantTx(db, organizationId, async (tx) => {
      const [row] = await tx.select().from(organizations).where(eq(organizations.id, organizationId)).limit(1);

      return row;
    }),
  ]);
  const currency = orgRow?.baseCurrency ?? 'PKR';
  const labels = lots.labels;
  const perPage = 18;
  const totalPages = Math.max(1, Math.ceil(labels.length / perPage));

  return renderPdfBuffer({ size: 'A4', margin: 0 }, (doc) => {
    const margin = 28;
    const cols = 3;
    const gap = 10;
    const cardW = (595.28 - margin * 2 - gap * (cols - 1)) / cols;
    const cardH = 104;

    function drawPageHeader(pageNo: number) {
      doc.fillColor('#09090b').font('Helvetica-Bold').fontSize(11).text(
        safeText(`${orgRow?.name ?? 'TezAccount'} - Printable Shelf & Barcode Labels (${labels.length})`),
        margin,
        20,
        { width: 420 }
      );
      doc.fillColor('#71717a').font('Helvetica').fontSize(8.5).text(
        `Page ${pageNo} of ${totalPages}`,
        margin + 420,
        22,
        { width: 595.28 - margin * 2 - 420, align: 'right' }
      );
    }

    drawPageHeader(1);

    if (labels.length === 0) {
      doc.fillColor('#71717a').font('Helvetica').fontSize(9).text('No active stock batches found to print labels.', margin, 50);

      return;
    }

    labels.forEach((lbl, idx) => {
      if (idx > 0 && idx % perPage === 0) {
        doc.addPage({ size: 'A4', margin: 0 });
        drawPageHeader(Math.floor(idx / perPage) + 1);
      }

      const pageIdx = idx % perPage;
      const col = pageIdx % cols;
      const row = Math.floor(pageIdx / cols);
      const x = margin + col * (cardW + gap);
      const y = 44 + row * (cardH + gap);

      doc.roundedRect(x, y, cardW, cardH, 6).lineWidth(0.75).strokeColor('#d4d4d8').stroke();
      doc.fillColor('#09090b').font('Helvetica-Bold').fontSize(8.5).text(safeText(lbl.productCode), x + 8, y + 8, { width: cardW * 0.52, ellipsis: true, lineBreak: false });
      doc.fillColor('#059669').font('Courier-Bold').fontSize(8.5).text(formatMoney(lbl.salePrice, currency), x + cardW * 0.52, y + 8, { width: cardW * 0.44, align: 'right', lineBreak: false });
      doc.fillColor('#18181b').font('Helvetica').fontSize(8).text(safeText(lbl.productName), x + 8, y + 22, { width: cardW - 16, ellipsis: true, lineBreak: false });
      doc.fillColor('#52525b').font('Helvetica').fontSize(7).text(
        safeText(`Batch: ${lbl.lotCode} | ${lbl.warehouseName}`),
        x + 8,
        y + 35,
        { width: cardW - 16, ellipsis: true, lineBreak: false }
      );
      const barcodeVal = lbl.barcode.trim() || lbl.productCode;
      const encodedText = drawCode128Barcode(doc, barcodeVal, x + 8, y + 50, cardW - 16, 26);

      doc.fillColor('#18181b').font('Courier').fontSize(6.8).text(safeText(encodedText), x + 8, y + 80, { width: cardW - 16, align: 'center', ellipsis: true, lineBreak: false });
    });
  });
}
