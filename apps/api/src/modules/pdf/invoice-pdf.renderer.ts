import { formatDisplayDate } from '@tezaccount/shared';
import {
  printedLotCode, renderThermalSalesInvoicePdf,
  type SalesInvoicePdfDetail,
} from './invoice-thermal.renderer.js';
import { A4_CONTENT_W, A4_MARGIN, formatMoney, renderPdfBuffer, safeText, taxLabel } from './pdf-core.helper.js';
import {
  drawA4Letterhead,
  drawPartyAndMetaBox,
  drawTotalsAndSignatures,
  drawVectorTable,
  formatVoucherStatus,
} from './pdf-layout.helper.js';

export type InvoicePdfTemplate = 'a4' | 'mini80mm' | 'urdu' | 'delivery_note' | 'journal_fifo';

function printedItem(line: SalesInvoicePdfDetail['lines'][number]) {
  const name = safeText(line.productName, line.productCode || 'Item');

  return line.serialNumber ? name + ' (S/N ' + safeText(line.serialNumber) + ')' : name;
}

function resolveInvoiceTitle(docType: string, template: InvoicePdfTemplate): string {
  const base = docType === 'SC' ? 'SALES CREDIT NOTE' : 'SALES INVOICE';

  if (template === 'delivery_note') {
    return 'DELIVERY CHALLAN';
  }

  if (template === 'journal_fifo') {
    return 'VOUCHER AUDIT & FIFO';
  }

  if (template === 'urdu') {
    return `${base} / BILL`;
  }

  return base;
}

export async function renderSalesInvoicePdf(d: SalesInvoicePdfDetail, template: InvoicePdfTemplate): Promise<Buffer> {
  if (template === 'mini80mm') {
    return renderThermalSalesInvoicePdf(d);
  }

  return renderPdfBuffer({ size: 'A4', margin: A4_MARGIN }, (doc) => {
    const isUrdu = template === 'urdu';
    const isSc = d.invoice.docType === 'SC';
    const title = resolveInvoiceTitle(d.invoice.docType, template);

    const fmtDate = (iso: string | null | undefined) => formatDisplayDate(iso, d.org.dateFormat);
    let y = drawA4Letterhead(doc, d.org, title, d.invoice.invoiceNumber, `Status: ${formatVoucherStatus(d.invoice.status)}`);
    const metaPairs: Array<[string, string]> = [
      [isUrdu ? 'Tareekh / Date' : 'Invoice Date', fmtDate(d.invoice.invoiceDate)],
      [isUrdu ? 'Akhri Tareekh / Due' : 'Due Date', fmtDate(d.invoice.dueDate)],
      ['Reference', d.invoice.reference || '-'],
      ['Currency', d.org.currency],
    ];

    if (d.invoice.fbrInvoiceNumber) {
      metaPairs.push(['FBR Invoice #', d.invoice.fbrInvoiceNumber]);
    }

    y = drawPartyAndMetaBox(
      doc,
      y,
      isUrdu ? 'Banaam / Customer' : 'Bill To Customer',
      [
        safeText(d.customer.name, d.customer.accountNumber),
        `Account #: ${d.customer.accountNumber}`,
        d.customer.phone ? `Phone: ${d.customer.phone}` : '',
        d.customer.address,
      ].filter(Boolean),
      metaPairs
    );

    if (template === 'delivery_note') {
      y = drawVectorTable(
        doc, y,
        [
          { label: '#', width: 28 }, { label: 'SKU', width: 85 }, { label: 'Item Description', width: 195 },
          { label: 'Division', width: 75 }, { label: 'Lot / Warranty', width: 90 }, { label: 'Qty', width: A4_CONTENT_W - 473, align: 'right' },
        ],
        d.lines.map((l, idx) => [
          String(idx + 1), l.productCode, printedItem(l), l.unitName, printedLotCode(l) || (l.claimExpiresAt ? fmtDate(l.claimExpiresAt) : '-'), String(l.qty),
        ])
      );
      drawTotalsAndSignatures(
        doc, y,
        [{ label: 'Total Units Dispatched', value: String(d.lines.reduce((s, l) => s + l.qty, 0)), bold: true, accent: true }],
        ['Prepared By / Storekeeper', 'Driver / Gate Pass', 'Received In Good Order (Sign & CNIC)'],
        d.invoice.notes || 'Goods received in sound condition. Warranty claims require original batch code.'
      );

      return;
    }

    if (template === 'journal_fifo') {
      y = drawVectorTable(
        doc, y,
        [
          { label: 'Code', width: 62 }, { label: 'Nominal Account', width: 165 }, { label: 'Narration', width: 166 },
          { label: 'Debit', width: 65, align: 'right' }, { label: 'Credit', width: A4_CONTENT_W - 458, align: 'right' },
        ],
        d.journalLines.map((jl) => [
          jl.code, jl.account, jl.description,
          jl.debit > 0 ? formatMoney(jl.debit, '') : '-',
          jl.credit > 0 ? formatMoney(jl.credit, '') : '-',
        ])
      );
      const totalCogs = d.fifoConsumptions.reduce((s, c) => s + c.totalCost, 0);

      if (d.fifoConsumptions.length > 0) {
        y = drawVectorTable(
          doc, y,
          [
            { label: 'FIFO Layer #', width: 95 }, { label: 'Qty Consumed', width: 110, align: 'right' },
            { label: 'Unit Cost', width: 155, align: 'right' }, { label: 'Total COGS', width: A4_CONTENT_W - 360, align: 'right' },
          ],
          d.fifoConsumptions.map((c, i) => [`Layer ${i + 1}`, String(c.qtyConsumed), formatMoney(c.unitCost, d.org.currency), formatMoney(c.totalCost, d.org.currency)])
        );
      }

      const auditTotals = isSc
        ? [
            { label: 'Credit Note Amount', value: formatMoney(d.invoice.total, d.org.currency), bold: true, accent: true },
          ]
        : [
            { label: 'Net Sales Revenue', value: formatMoney(d.invoice.subtotal - d.invoice.discount, d.org.currency) },
            { label: 'FIFO Cost of Goods', value: formatMoney(totalCogs, d.org.currency) },
            { label: 'Gross Margin', value: formatMoney(d.invoice.subtotal - d.invoice.discount - totalCogs, d.org.currency), bold: true, accent: true },
          ];

      drawTotalsAndSignatures(doc, y, auditTotals, ['Prepared By', 'Accountant Review', 'Director Approval']);

      return;
    }

    const itemRows = d.lines.length > 0
      ? d.lines.map((l, idx) => [
          String(idx + 1),
          `${printedItem(l)}${l.claimExpiresAt ? ` (Wty: ${fmtDate(l.claimExpiresAt)})` : ''}`,
          l.unitName, String(l.qty), formatMoney(l.unitPrice, ''), l.tax > 0 ? formatMoney(l.tax, '') : '-', formatMoney(l.lineTotal, ''),
        ])
      : [['1', d.invoice.notes || (isSc ? 'Sales Credit / Return Adjustment' : 'Posted Sales Voucher'), 'General', '1', formatMoney(d.invoice.subtotal, ''), d.invoice.tax > 0 ? formatMoney(d.invoice.tax, '') : '-', formatMoney(d.invoice.total, '')]];

    y = drawVectorTable(
      doc, y,
      [
        { label: '#', width: 22 },
        { label: isUrdu ? 'Tafseel / Item' : 'Item & Lot / Warranty', width: 192 },
        { label: 'Division', width: 66 },
        { label: 'Qty', width: 46, align: 'right' },
        { label: 'Rate', width: 64, align: 'right' },
        { label: 'Tax', width: 52, align: 'right' },
        { label: isUrdu ? 'Raqam' : 'Line Total', width: A4_CONTENT_W - 442, align: 'right' },
      ],
      itemRows
    );

    const sliceNote = d.slices.length > 0
      ? `Divisions: ${d.slices.map((s) => `${s.unitName} (${formatMoney(s.remaining, d.org.currency)} due)`).join(' | ')}`
      : '';
    const note = [d.lines.length ? d.invoice.notes : '', sliceNote].filter(Boolean).join('\n');

    const balanceLabel = isUrdu ? 'Baqaya Raqam' : 'Balance Due';

    drawTotalsAndSignatures(
      doc, y,
      [
        { label: isUrdu ? 'Zaili Raqam' : 'Subtotal', value: formatMoney(d.invoice.subtotal, d.org.currency) },
        ...(d.invoice.discount > 0 ? [{ label: 'Discount', value: `-${formatMoney(d.invoice.discount, d.org.currency)}` }] : []),
        ...(d.invoice.tax > 0 ? [{ label: taxLabel(d.org, 'Sales Tax / GST'), value: formatMoney(d.invoice.tax, d.org.currency) }] : []),
        { label: isUrdu ? 'Kul Raqam' : 'Grand Total', value: formatMoney(d.invoice.total, d.org.currency), bold: true },
        ...(!isSc ? [{ label: isUrdu ? 'Wasool Shuda' : 'Paid / Credited', value: formatMoney(d.invoice.paid + d.invoice.credited, d.org.currency) }] : []),
        { label: isSc ? 'Credit Issued' : balanceLabel, value: formatMoney(isSc ? d.invoice.total : d.invoice.balanceDue, d.org.currency), bold: true, accent: true },
      ],
      [isUrdu ? 'Tayyar Kuninda' : 'Prepared By', isUrdu ? 'Khareedar' : 'Customer Signature'],
      note
    );
  });
}
