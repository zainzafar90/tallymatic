import { formatDisplayDate } from '@tezaccount/shared';
import type { getSalesInvoiceDetail } from '../sales/sales-invoice-detail.query.js';
import {
  THERMAL_80MM_W,
  drawThermalTwoCol,
  formatMoney,
  measureThermalHeight,
  renderPdfBuffer,
  safeText,
  taxLabel,
  type PdfDoc,
} from './pdf-core.helper.js';

export type SalesInvoicePdfDetail = Awaited<ReturnType<typeof getSalesInvoiceDetail>>;

export function printedLotCode(line: SalesInvoicePdfDetail['lines'][number]) {
  return line.serialNumber?.trim().toLowerCase() === line.lotCode.trim().toLowerCase() ? '' : line.lotCode;
}

function drawThermalBody(doc: PdfDoc, d: SalesInvoicePdfDetail): number {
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

  if (d.org.phone || d.org.ntn) {
    doc.text(safeText([d.org.phone, d.org.ntn && `NTN: ${d.org.ntn}`].filter(Boolean).join(' | ')), m, doc.y + 1, { width: w, align: 'center' });
  }

  sep();
  doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#09090b').text(d.invoice.docType === 'SC' ? 'SALES CREDIT NOTE' : 'SALES INVOICE / RECEIPT', m, doc.y, { width: w, align: 'center' });
  const fmtDate = (iso: string | null | undefined) => formatDisplayDate(iso, d.org.dateFormat);

  doc.font('Courier').fontSize(7.5).fillColor('#18181b');
  doc.text(safeText(`Doc #: ${d.invoice.invoiceNumber}  Date: ${fmtDate(d.invoice.invoiceDate)}`), m, doc.y + 2, { width: w });
  doc.text(safeText(`Party: ${safeText(d.customer.name, d.customer.accountNumber)}`), m, doc.y + 1, { width: w });
  sep();

  for (const line of d.lines) {
    if (doc.y + 34 > doc.page.height - 14) {
      doc.addPage({ size: [THERMAL_80MM_W, doc.page.height], margin: 0 });
      doc.y = 10;
    }

    doc.font('Helvetica-Bold').fontSize(7.5).fillColor('#09090b').text(safeText(line.productName, line.productCode || 'Item'), m, doc.y, { width: w });
    drawThermalTwoCol(doc, m, w, `${line.qty} x ${formatMoney(line.unitPrice, '')}`, formatMoney(line.lineTotal, ''), { leftFont: 'Courier', rightFont: 'Courier-Bold' });

    if (line.serialNumber) {
      doc.font('Courier').fontSize(7).text(safeText('S/N ' + line.serialNumber), m, doc.y, { width: w });
    }

    if (line.claimExpiresAt) {
      const lot = printedLotCode(line);

      doc.font('Helvetica').fontSize(6.5).fillColor('#047857').text(safeText(`Warranty until ${fmtDate(line.claimExpiresAt)}${lot ? ` | Lot ${lot}` : ''}`), m, doc.y, { width: w });
    }

    doc.y += 2;
  }

  sep();
  drawThermalTwoCol(doc, m, w, 'Subtotal', formatMoney(d.invoice.subtotal, d.org.currency));

  if (d.invoice.discount > 0) {
    drawThermalTwoCol(doc, m, w, 'Discount', `-${formatMoney(d.invoice.discount, d.org.currency)}`);
  }

  if (d.invoice.tax > 0) {
    drawThermalTwoCol(doc, m, w, taxLabel(d.org, 'GST / Tax'), formatMoney(d.invoice.tax, d.org.currency));
  }

  drawThermalTwoCol(doc, m, w, 'NET TOTAL', formatMoney(d.invoice.total, d.org.currency), { bold: true, size: 8.5 });
  drawThermalTwoCol(doc, m, w, d.invoice.credited > 0 ? 'Paid / Credited' : 'Paid', formatMoney(d.invoice.paid + d.invoice.credited, d.org.currency));
  drawThermalTwoCol(doc, m, w, 'Balance Due', formatMoney(d.invoice.balanceDue, d.org.currency), { bold: true, size: 8.5 });

  if (d.invoice.notes) {
    doc.font('Helvetica').fontSize(7).fillColor('#3f3f46').text(safeText(`Notes: ${d.invoice.notes}`), m, doc.y + 3, { width: w });
  }

  sep();

  if (d.org.fiscalMode !== 'off') {
    const fbrText = `FBR ${d.org.fiscalMode.toUpperCase()}${d.org.fbrPosId ? ` | POS ${d.org.fbrPosId}` : ''}${d.invoice.fbrInvoiceNumber ? ` | #${d.invoice.fbrInvoiceNumber}` : ''}`;

    doc.font('Helvetica-Bold').fontSize(7).fillColor('#047857').text(safeText(fbrText), m, doc.y, { width: w, align: 'center' });
  }

  doc.font('Helvetica').fontSize(7).fillColor('#52525b').text('Thank you for your business! Powered by TezAccount', m, doc.y + 3, { width: w, align: 'center' });

  return doc.y;
}

export function renderThermalSalesInvoicePdf(d: SalesInvoicePdfDetail): Promise<Buffer> {
  const height = measureThermalHeight((probe) => drawThermalBody(probe, d));

  return renderPdfBuffer({ size: [THERMAL_80MM_W, height], margin: 0 }, (doc) => {
    drawThermalBody(doc, d);
  });
}
