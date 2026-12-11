import { formatDisplayDate } from '@tezaccount/shared';
import type { SalesQuotationDetail } from '../sales/quotation-detail.query.js';
import {
  A4_CONTENT_W,
  A4_MARGIN,
  THERMAL_80MM_W,
  drawThermalTwoCol,
  formatMoney,
  measureThermalHeight,
  renderPdfBuffer,
  safeText,
  type PdfDoc,
} from './pdf-core.helper.js';
import {
  drawA4Letterhead,
  drawPartyAndMetaBox,
  drawTotalsAndSignatures,
  drawVectorTable,
  formatVoucherStatus,
} from './pdf-layout.helper.js';

export type QuotationPdfTemplate = 'a4' | 'mini80mm' | 'urdu';

function drawThermalQuotationBody(doc: PdfDoc, d: SalesQuotationDetail): number {
  const m = 10;
  const w = THERMAL_80MM_W - m * 2;
  const sep = () => {
    doc.moveTo(m, doc.y + 3).lineTo(m + w, doc.y + 3).dash(2, { space: 2 }).strokeColor('#71717a').stroke().undash();
    doc.y += 7;
  };

  doc.fillColor('#09090b').font('Helvetica-Bold').fontSize(10.5).text(safeText(d.org.name, 'TezAccount'), m, 10, { width: w, align: 'center' });
  doc.font('Helvetica').fontSize(7.5).fillColor('#3f3f46');

  if (d.org.address) {
    doc.text(safeText(d.org.address), m, doc.y + 1, { width: w, align: 'center' });
  }

  if (d.org.phone) {
    doc.text(safeText(d.org.phone), m, doc.y + 1, { width: w, align: 'center' });
  }

  sep();
  doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#09090b').text('SALES QUOTATION', m, doc.y, { width: w, align: 'center' });
  const fmtDate = (iso: string | null | undefined) => formatDisplayDate(iso, d.org.dateFormat);

  doc.font('Courier').fontSize(7.5).fillColor('#18181b');
  doc.text(safeText(`Quote #: ${d.quotation.docNumber}  Date: ${fmtDate(d.quotation.docDate)}`), m, doc.y + 2, { width: w });

  if (d.quotation.reference) {
    doc.text(safeText(`Doc No.: ${d.quotation.reference}`), m, doc.y + 1, { width: w });
  }

  doc.text(safeText(`Party: ${safeText(d.customer.name, d.customer.accountNumber)}`), m, doc.y + 1, { width: w });
  sep();

  for (const line of d.lines) {
    if (doc.y + 30 > doc.page.height - 14) {
      doc.addPage({ size: [THERMAL_80MM_W, doc.page.height], margin: 0 });
      doc.y = 10;
    }

    doc.font('Helvetica-Bold').fontSize(7.5).fillColor('#09090b').text(safeText(line.productName, line.productCode || 'Item'), m, doc.y, { width: w });
    drawThermalTwoCol(doc, m, w, `${line.qty} x ${formatMoney(line.unitPrice, '')}`, formatMoney(line.lineTotal, ''), {
      leftFont: 'Courier',
      rightFont: 'Courier-Bold',
    });
    doc.y += 2;
  }

  sep();
  drawThermalTwoCol(doc, m, w, 'Total Qty', String(d.quotation.totalQty));
  drawThermalTwoCol(doc, m, w, 'TOTAL ESTIMATE', formatMoney(d.quotation.total, d.org.currency), { bold: true, size: 8.5 });
  sep();
  doc.font('Helvetica').fontSize(6.5).fillColor('#52525b').text('Quotation only — stock & ledger remain unaffected until approved.', m, doc.y, { width: w, align: 'center' });

  return doc.y + 12;
}

export async function renderSalesQuotationPdf(d: SalesQuotationDetail, template: QuotationPdfTemplate): Promise<Buffer> {
  if (template === 'mini80mm') {
    const height = measureThermalHeight((doc) => drawThermalQuotationBody(doc, d));

    return renderPdfBuffer({ size: [THERMAL_80MM_W, height], margin: 0 }, (doc) => {
      drawThermalQuotationBody(doc, d);
    });
  }

  return renderPdfBuffer({ size: 'A4', margin: A4_MARGIN }, (doc) => {
    const isUrdu = template === 'urdu';
    const title = isUrdu ? 'SALES QUOTATION / TAKHMEENA' : 'SALES QUOTATION';
    let y = drawA4Letterhead(doc, d.org, title, d.quotation.docNumber, `Status: ${formatVoucherStatus(d.quotation.status)}`);

    y = drawPartyAndMetaBox(
      doc,
      y,
      isUrdu ? 'Banaam / Customer' : 'Quoted For Customer',
      [
        safeText(d.customer.name, d.customer.accountNumber),
        d.customer.accountNumber ? `Account #: ${d.customer.accountNumber}` : '',
        d.customer.phone ? `Phone: ${d.customer.phone}` : '',
        d.customer.address,
      ].filter(Boolean),
      [
        [isUrdu ? 'Tareekh / Date' : 'Quote Date', formatDisplayDate(d.quotation.docDate, d.org.dateFormat)],
        [isUrdu ? 'Miyaad / Valid Until' : 'Valid Until', formatDisplayDate(d.quotation.dueDate, d.org.dateFormat)],
        ['Doc No.', d.quotation.reference || '-'],
        ['Currency', d.org.currency],
      ]
    );

    const rows = d.lines.map((l, idx) => [
      String(idx + 1),
      safeText(l.productCode, '-'),
      safeText(l.productName, l.productCode || 'Item'),
      l.unitName,
      String(l.qty),
      formatMoney(l.unitPrice, ''),
      l.discountPct > 0 ? `${l.discountPct}%` : '-',
      formatMoney(l.lineTotal, ''),
    ]);

    y = drawVectorTable(
      doc,
      y,
      [
        { label: '#', width: 22 },
        { label: 'Code', width: 58 },
        { label: isUrdu ? 'Tafseel / Item' : 'Product / Item', width: 170 },
        { label: 'Division', width: 62 },
        { label: 'Qty', width: 42, align: 'right' },
        { label: 'Rate', width: 56, align: 'right' },
        { label: 'Disc', width: 38, align: 'right' },
        { label: isUrdu ? 'Raqam' : 'Amount', width: A4_CONTENT_W - 448, align: 'right' },
      ],
      rows
    );

    const note =
      d.quotation.notes ||
      'System-generated quotation. Inventory stock and customer ledger remain unaffected until approved into an invoice.';

    drawTotalsAndSignatures(
      doc,
      y,
      [
        { label: isUrdu ? 'Kul Miqdaar / Total Qty' : 'Total Qty', value: String(d.quotation.totalQty) },
        { label: isUrdu ? 'Kul Raqam / Grand Total' : 'Grand Total', value: formatMoney(d.quotation.total, d.org.currency), bold: true, accent: true },
      ],
      [isUrdu ? 'Tayyar Kuninda' : 'Prepared By', isUrdu ? 'Khareedar' : 'Customer Confirmation'],
      note
    );
  });
}
