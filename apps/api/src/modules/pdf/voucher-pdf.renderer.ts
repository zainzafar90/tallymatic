import { formatDisplayDate } from '@tezaccount/shared';
import type { getSupplierBillDetail, getSupplierPaymentDetail } from '../purchases/purchase-detail-and-statement.query.js';
import type { getSalesReceiptDetail } from '../sales/sales-receipt-detail.query.js';
import { A4_CONTENT_W, A4_MARGIN, formatMoney, renderPdfBuffer, renderThermalVoucher, safeText, taxLabel } from './pdf-core.helper.js';
import {
  drawA4Letterhead,
  drawPartyAndMetaBox,
  drawTotalsAndSignatures,
  drawVectorTable,
  formatVoucherStatus,
} from './pdf-layout.helper.js';

export type ReceiptPdfDetail = Awaited<ReturnType<typeof getSalesReceiptDetail>>;
export type SupplierBillPdfDetail = Awaited<ReturnType<typeof getSupplierBillDetail>>;
export type SupplierPaymentPdfDetail = Awaited<ReturnType<typeof getSupplierPaymentDetail>>;
export type VoucherPdfTemplate = 'a4' | 'mini80mm';

export async function renderSalesReceiptPdf(d: ReceiptPdfDetail, template: VoucherPdfTemplate): Promise<Buffer> {
  const fmtDate = (iso: string | null | undefined) => formatDisplayDate(iso, d.org.dateFormat);

  if (template === 'mini80mm') {
    return renderThermalVoucher(
      d.org, 'CUSTOMER RECEIPT VOUCHER', d.receipt.voucherNo, fmtDate(d.receipt.receiptDate),
      safeText(d.customer.name, d.customer.accountNumber),
      [
        ['Payment Mode', d.receipt.paymentMode.toUpperCase()],
        ['Deposit Account', `${d.receipt.bankCode} ${d.receipt.bankName}`],
        ['Cash / Bank Received', formatMoney(d.receipt.cashAmount, d.org.currency)],
        ...(d.receipt.whtAmount > 0 ? [['WHT Certificate', formatMoney(d.receipt.whtAmount, d.org.currency)] as [string, string]] : []),
        ...(d.receipt.unallocated > 0 ? [['Unapplied Advance', formatMoney(d.receipt.unallocated, d.org.currency)] as [string, string]] : []),
        ...(d.receipt.notes ? [['Notes', safeText(d.receipt.notes)] as [string, string]] : []),
        ['TOTAL SETTLED', formatMoney(d.receipt.totalSettled, d.org.currency)],
      ],
      'Received with thanks | TezAccount'
    );
  }

  return renderPdfBuffer({ size: 'A4', margin: A4_MARGIN }, (doc) => {
    let y = drawA4Letterhead(doc, d.org, 'CUSTOMER RECEIPT', d.receipt.voucherNo, `Mode: ${d.receipt.paymentMode.toUpperCase()}`);

    y = drawPartyAndMetaBox(
      doc, y, 'Received From Customer',
      [safeText(d.customer.name, d.customer.accountNumber), `Account #: ${d.customer.accountNumber}`, d.customer.phone ? `Phone: ${d.customer.phone}` : ''].filter(Boolean),
      [
        ['Receipt Date', fmtDate(d.receipt.receiptDate)],
        ['Deposit Account', `${d.receipt.bankCode} ${d.receipt.bankName}`],
        ['Split Mode', d.receipt.allocationMode],
        ['Reference', d.receipt.reference || '-'],
      ]
    );
    const allocTableRows = d.allocations.map((a) => [a.invoiceNumber, a.unitName, formatMoney(a.allocated, d.org.currency)]);

    if (d.receipt.unallocated > 0 || allocTableRows.length === 0) {
      allocTableRows.push([
        'On-Account Credit / Unapplied',
        'Customer Ledger (230201)',
        formatMoney(d.receipt.unallocated > 0 ? d.receipt.unallocated : d.receipt.totalSettled, d.org.currency),
      ]);
    }

    y = drawVectorTable(
      doc, y,
      [{ label: 'Invoice #', width: 175 }, { label: 'Business Division', width: 220 }, { label: 'Amount Allocated', width: A4_CONTENT_W - 395, align: 'right' }],
      allocTableRows
    );
    drawTotalsAndSignatures(
      doc, y,
      [
        { label: 'Cash / Bank Received', value: formatMoney(d.receipt.cashAmount, d.org.currency) },
        ...(d.receipt.whtAmount > 0 ? [{ label: 'WHT Deducted', value: formatMoney(d.receipt.whtAmount, d.org.currency) }] : []),
        { label: 'Total Credited', value: formatMoney(d.receipt.totalSettled, d.org.currency), bold: true, accent: true },
      ],
      ['Cashier / Receiver', 'Customer Acknowledgement'],
      d.receipt.notes
    );
  });
}

export async function renderSupplierBillPdf(d: SupplierBillPdfDetail, template: VoucherPdfTemplate): Promise<Buffer> {
  const fmtDate = (iso: string | null | undefined) => formatDisplayDate(iso, d.org.dateFormat);
  const isForeignBill = Boolean(d.bill.currencyCode && d.bill.currencyCode !== d.org.currency);
  const billCurrencyMeta = isForeignBill ? `${d.bill.currencyCode} @ ${d.bill.exchangeRate}` : d.org.currency;

  if (template === 'mini80mm') {
    return renderThermalVoucher(
      d.org, d.bill.docType === 'VC' ? 'SUPPLIER CREDIT NOTE' : 'SUPPLIER BILL VOUCHER',
      d.bill.billNumber, fmtDate(d.bill.billDate), safeText(d.supplier.name, d.supplier.accountNumber),
      [
        ['Due Date', fmtDate(d.bill.dueDate)],
        ...(isForeignBill ? [['Currency', billCurrencyMeta] as [string, string], ['Foreign Total', formatMoney(d.bill.totalTxn, d.bill.currencyCode)] as [string, string]] : []),
        ['Subtotal', formatMoney(d.bill.subtotal, d.org.currency)],
        ['Tax', formatMoney(d.bill.tax, d.org.currency)],
        ['TOTAL BILL', formatMoney(d.bill.total, d.org.currency)],
        ...(d.bill.credited > 0 ? [['Credited (VC)', formatMoney(d.bill.credited, d.org.currency)] as [string, string]] : []),
        ...(d.bill.notes ? [['Notes', safeText(d.bill.notes)] as [string, string]] : []),
        ['Balance Due', formatMoney(d.bill.balanceDue, d.org.currency)],
      ],
      'Purchase & Dual-Clock Inventory Voucher | TezAccount'
    );
  }

  return renderPdfBuffer({ size: 'A4', margin: A4_MARGIN }, (doc) => {
    const title = d.bill.docType === 'VC' ? 'SUPPLIER CREDIT NOTE' : 'SUPPLIER BILL (VI)';
    let y = drawA4Letterhead(doc, d.org, title, d.bill.billNumber, `Status: ${formatVoucherStatus(d.bill.status)}`);

    y = drawPartyAndMetaBox(
      doc, y, 'Supplier / Vendor',
      [safeText(d.supplier.name, d.supplier.accountNumber), `Account #: ${d.supplier.accountNumber}`, d.supplier.phone ? `Phone: ${d.supplier.phone}` : '', d.supplier.address].filter(Boolean),
      [['Bill Date', fmtDate(d.bill.billDate)], ['Due Date', fmtDate(d.bill.dueDate)], ['Currency', billCurrencyMeta], ...(d.bill.shipmentRef ? [['Shipment Ref', d.bill.shipmentRef] as [string, string]] : [['Voucher Type', d.bill.docType] as [string, string]])]
    );
    const tableRows = [
      ...d.lines.map((l) => {
        const wtyDate = l.supplierWarrantyUntil || l.shelfExpiryDate;

        return [
          `${safeText(l.productName, l.productCode || 'Item')}${l.lotCode ? ` (${l.lotCode})` : ''}`,
          wtyDate ? fmtDate(wtyDate) : '-', String(l.qty), formatMoney(l.unitCost, ''), formatMoney(l.lineTotal, ''),
        ];
      }),
      ...d.expenseLines.map((e) => [
        `${e.accountCode} ${e.accountName} - ${e.description}`,
        'Expense', '1', formatMoney(e.amount, ''), formatMoney(e.amount, ''),
      ]),
    ];

    y = drawVectorTable(
      doc, y,
      [
        { label: 'Item / Expense & Lot', width: 225 }, { label: 'Warranty / Expiry', width: 95 },
        { label: 'Qty', width: 45, align: 'right' }, { label: 'Unit Cost', width: 75, align: 'right' },
        { label: 'Ex-Tax Total', width: A4_CONTENT_W - 440, align: 'right' },
      ],
      tableRows.length > 0 ? tableRows : [['Posted Supplier Adjustment', '-', '1', formatMoney(d.bill.subtotal, ''), formatMoney(d.bill.subtotal, '')]]
    );
    drawTotalsAndSignatures(
      doc, y,
      [
        ...(isForeignBill ? [{ label: `Foreign Total (${d.bill.currencyCode})`, value: formatMoney(d.bill.totalTxn, d.bill.currencyCode) }] : []),
        { label: 'Subtotal (Ex-Tax)', value: formatMoney(d.bill.subtotal, d.org.currency) },
        ...(d.bill.tax > 0 ? [{ label: taxLabel(d.org, 'Input Tax / GST'), value: formatMoney(d.bill.tax, d.org.currency) }] : []),
        { label: 'Bill Total', value: formatMoney(d.bill.total, d.org.currency), bold: true },
        { label: 'Paid', value: formatMoney(d.bill.paid, d.org.currency) },
        ...(d.bill.credited > 0 ? [{ label: 'Supplier Credits', value: formatMoney(d.bill.credited, d.org.currency) }] : []),
        { label: 'Payable Due', value: formatMoney(d.bill.balanceDue, d.org.currency), bold: true, accent: true },
      ],
      ['Prepared By', 'Store Verification', 'Approved By'],
      d.bill.notes || undefined
    );
  });
}

export async function renderSupplierPaymentPdf(d: SupplierPaymentPdfDetail, template: VoucherPdfTemplate): Promise<Buffer> {
  const fmtDate = (iso: string | null | undefined) => formatDisplayDate(iso, d.org.dateFormat);
  const isForeignPay = Boolean(d.payment.currencyCode && d.payment.currencyCode !== d.org.currency);
  const payCurrencyMeta = isForeignPay ? `${d.payment.currencyCode} @ ${d.payment.exchangeRate}` : d.org.currency;

  if (template === 'mini80mm') {
    return renderThermalVoucher(
      d.org, 'SUPPLIER PAYMENT VOUCHER', d.payment.voucherNo, fmtDate(d.payment.paymentDate),
      safeText(d.supplier.name, d.supplier.accountNumber),
      [
        ['Paid From', `${d.payment.bankCode} ${d.payment.bankName}`],
        ...(isForeignPay ? [['Foreign Paid', formatMoney(d.payment.cashAmountTxn, d.payment.currencyCode)] as [string, string]] : []),
        ['Cash / Bank Paid', formatMoney(d.payment.cashAmount, d.org.currency)],
        ...(d.payment.whtAmount > 0 ? [['WHT Withheld', formatMoney(d.payment.whtAmount, d.org.currency)] as [string, string]] : []),
        ...(d.payment.unallocated > 0 ? [['Unapplied Advance', formatMoney(d.payment.unallocated, d.org.currency)] as [string, string]] : []),
        ...(d.payment.notes ? [['Notes', safeText(d.payment.notes)] as [string, string]] : []),
        ['TOTAL SETTLED', formatMoney(d.payment.totalSettled, d.org.currency)],
      ],
      'Payment Voucher | TezAccount'
    );
  }

  return renderPdfBuffer({ size: 'A4', margin: A4_MARGIN }, (doc) => {
    let y = drawA4Letterhead(doc, d.org, 'SUPPLIER PAYMENT', d.payment.voucherNo, `Voucher: ${d.payment.docType}`);

    y = drawPartyAndMetaBox(
      doc, y, 'Paid To Supplier',
      [safeText(d.supplier.name, d.supplier.accountNumber), `Account #: ${d.supplier.accountNumber}`, d.supplier.phone ? `Phone: ${d.supplier.phone}` : ''].filter(Boolean),
      [['Payment Date', fmtDate(d.payment.paymentDate)], ['Paid From Account', `${d.payment.bankCode} ${d.payment.bankName}`], ['Currency', payCurrencyMeta]]
    );
    const allocTableRows = d.allocations.map((a) => [a.billNumber, a.unitName, formatMoney(a.allocated, d.org.currency)]);

    if (d.payment.unallocated > 0 || allocTableRows.length === 0) {
      allocTableRows.push([
        'Advance / Unapplied Payment',
        'Creditors Ledger (120101)',
        formatMoney(d.payment.unallocated > 0 ? d.payment.unallocated : d.payment.totalSettled, d.org.currency),
      ]);
    }

    y = drawVectorTable(
      doc, y,
      [{ label: 'Supplier Bill #', width: 175 }, { label: 'Business Division', width: 220 }, { label: 'Amount Paid', width: A4_CONTENT_W - 395, align: 'right' }],
      allocTableRows
    );
    drawTotalsAndSignatures(
      doc, y,
      [
        ...(isForeignPay ? [{ label: `Foreign Payout (${d.payment.currencyCode})`, value: formatMoney(d.payment.cashAmountTxn, d.payment.currencyCode) }] : []),
        { label: 'Cash / Bank Paid', value: formatMoney(d.payment.cashAmount, d.org.currency) },
        ...(d.payment.realizedFxGainLoss !== 0 ? [{ label: 'Realized FX Gain / (Loss)', value: formatMoney(d.payment.realizedFxGainLoss, d.org.currency) }] : []),
        ...(d.payment.whtAmount > 0 ? [{ label: 'WHT Withheld', value: formatMoney(d.payment.whtAmount, d.org.currency) }] : []),
        { label: 'Total Settled', value: formatMoney(d.payment.totalSettled, d.org.currency), bold: true, accent: true },
      ],
      ['Prepared By', 'Authorized Signatory', 'Supplier Receiver'],
      d.payment.notes || undefined
    );
  });
}
