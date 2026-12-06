import { salesInvoices, salesReceipts, supplierBills, supplierPayments, type TallymaticTx } from '@tallymatic/db';
import { minorToNumber } from '@tallymatic/shared';
import type { ReportExecutionResult, ReportRunRequest } from './report-types.js';

function inDateRange(date: string, fromDate?: string, toDate?: string): boolean {
  if (fromDate && date < fromDate) {
    return false;
  }

  if (toDate && date > toDate) {
    return false;
  }

  return true;
}

export async function runTaxAndWhtEngine(
  tx: TallymaticTx,
  req: ReportRunRequest
): Promise<ReportExecutionResult> {
  if (req.engineId === 'tax_compliance') {
    const [rawInvs, rawBills] = await Promise.all([tx.select().from(salesInvoices), tx.select().from(supplierBills)]);
    const invRows = rawInvs.filter((i) => i.status !== 'voided' && inDateRange(i.invoiceDate, req.fromDate, req.toDate));
    const billRows = rawBills.filter((b) => b.status !== 'voided' && inDateRange(b.billDate, req.fromDate, req.toDate));
    const rows = [
      ...invRows.map((i) => {
        const sign = i.docType === 'SC' ? -1n : 1n;

        return {
          stream: i.docType === 'SC' ? 'Output GST Reversal (SC)' : 'Output GST (Sales)',
          docNumber: i.invoiceNumber,
          date: i.invoiceDate,
          taxable: minorToNumber((i.subtotalMinor - i.discountMinor) * sign),
          tax: minorToNumber(i.taxMinor * sign),
          total: minorToNumber(i.totalMinor * sign),
        };
      }),
      ...billRows.map((b) => {
        const sign = b.docType === 'VC' ? -1n : 1n;

        return {
          stream: b.docType === 'VC' ? 'Input GST Reversal (VC)' : 'Input GST (Purchases)',
          docNumber: b.billNumber,
          date: b.billDate,
          taxable: minorToNumber(b.subtotalMinor * sign),
          tax: minorToNumber(b.taxMinor * sign),
          total: minorToNumber(b.totalMinor * sign),
        };
      }),
    ];
    const outputTax = invRows.reduce((a, i) => a + i.taxMinor * (i.docType === 'SC' ? -1n : 1n), 0n);
    const inputTax = billRows.reduce((a, b) => a + b.taxMinor * (b.docType === 'VC' ? -1n : 1n), 0n);

    return {
      engineId: req.engineId,
      title: 'GST / ADT / FED & IRIS Tax Return Summary',
      presetName: req.presetName ?? 'GST Return Summary',
      basis: req.basis,
      generatedAt: new Date().toISOString(),
      emptyReason: rows.length === 0 ? 'empty_period' : 'ok',
      columns: [
        { key: 'stream', label: 'Tax Stream', type: 'string' },
        { key: 'docNumber', label: 'Document #', type: 'string' },
        { key: 'date', label: 'Date', type: 'string' },
        { key: 'taxable', label: 'Taxable Base', type: 'number' },
        { key: 'tax', label: 'Tax Amount', type: 'number' },
        { key: 'total', label: 'Gross Total', type: 'number' },
      ],
      rows,
      totals: {
        outputGst: minorToNumber(outputTax),
        inputGst: minorToNumber(inputTax),
        netPayable: minorToNumber(outputTax - inputTax),
      },
    };
  }

  const [spRows, srRows] = await Promise.all([tx.select().from(supplierPayments), tx.select().from(salesReceipts)]);
  const rows = [
    ...spRows
      .filter((p) => p.whtAmountMinor > 0n && inDateRange(p.paymentDate, req.fromDate, req.toDate))
      .map((p) => ({
        side: 'Supplier WHT (VPW)',
        voucher: p.voucherNo,
        date: p.paymentDate,
        cash: minorToNumber(p.cashAmountMinor),
        wht: minorToNumber(p.whtAmountMinor),
      })),
    ...srRows
      .filter((r) => r.whtAmountMinor > 0n && inDateRange(r.receiptDate, req.fromDate, req.toDate))
      .map((r) => ({
        side: 'Customer WHT (SR)',
        voucher: r.voucherNo,
        date: r.receiptDate,
        cash: minorToNumber(r.cashAmountMinor),
        wht: minorToNumber(r.whtAmountMinor),
      })),
  ];

  return {
    engineId: req.engineId,
    title: 'Withholding Tax (WHT) Compliance Register',
    presetName: req.presetName ?? 'Bills with WHT Deductions (By Date)',
    basis: req.basis,
    generatedAt: new Date().toISOString(),
    emptyReason: rows.length === 0 ? 'empty_period' : 'ok',
    columns: [
      { key: 'side', label: 'Stream', type: 'string' },
      { key: 'voucher', label: 'Voucher #', type: 'string' },
      { key: 'date', label: 'Date', type: 'string' },
      { key: 'cash', label: 'Cash Paid/Recvd', type: 'number' },
      { key: 'wht', label: 'WHT Withheld', type: 'number' },
    ],
    rows,
    totals: { entries: rows.length },
  };
}
