import type { TezAccountTx } from '@tezaccount/db';
import { resolveOrgBaseCurrencyTx } from '../fx/fx-context.helper.js';
import { minorToNumber, resolveReportVariant } from '@tezaccount/shared';
import { DomainError } from '../../infra/errors.js';
import { queryIrisAnnexH1Tx, queryIrisAnnexJTx } from '../tax/iris-annex.query.js';
import { queryTaxDocumentsTx } from '../tax/tax-documents.query.js';
import { queryWithholdingTx } from '../tax/withholding.query.js';
import { gstReport } from './gst-report.js';
import { reportProductFilterTx } from './report-product-filter.js';
import { taxControlReport, taxRatesReport } from './tax-control-report.js';
import { whtDocumentsReport } from './wht-documents-report.js';
import { whtSummaryReport } from './wht-summary-report.js';
import type { ReportExecutionResult, ReportRunRequest } from './report-types.js';

function taxStream(type: string, sign: number) {
  if (type === 'SC' || type === 'VC') {
    return type === 'SC' ? 'Output GST Reversal (SC)' : 'Input GST Reversal (VC)';
  }

  if (type === 'SI') {
    return sign < 0 ? 'Output GST Reversal (Void)' : 'Output GST (Sales)';
  }

  return sign < 0 ? 'Input GST Reversal (Void)' : 'Input GST (Purchases)';
}

export async function runTaxAndWhtEngine(
  tx: TezAccountTx,
  req: ReportRunRequest
): Promise<ReportExecutionResult> {
  const variant = resolveReportVariant(req.engineId, req.presetName);

  if (variant.endsWith('_rates')) {
    return taxRatesReport(tx, req, variant);
  }

  if (req.engineId === 'tax_compliance') {
    if (req.branchId && (variant === 'iris_j' || variant === 'iris_h1')) {
      throw new DomainError('IRIS annexes cannot be filtered by branch', 400, 'BRANCH_FILTER_UNSUPPORTED');
    }

    if (variant.startsWith('adt_') || variant.startsWith('fed_')) {
      return taxControlReport(tx, req, variant);
    }

    if (variant === 'iris_h1') {
      const rows = await queryIrisAnnexH1Tx(tx, req, await reportProductFilterTx(tx, req));

      return {
        engineId: req.engineId, title: 'FBR IRIS Annexure H1 — Stock & Output Sales Tax',
        presetName: req.presetName ?? 'Annexure H1 — All Products Stock Statement (IRIS)',
        basis: req.basis, generatedAt: new Date().toISOString(), emptyReason: rows.length === 0 ? 'empty_period' : 'ok',
        columns: [
          { key: 'hsCode', label: 'HS Code', type: 'string' }, { key: 'productCode', label: 'SKU', type: 'string' },
          { key: 'productName', label: 'Product', type: 'string' }, { key: 'purchasedQty', label: 'Purchased Qty', type: 'number' },
          { key: 'soldQty', label: 'Sold Qty', type: 'number' }, { key: 'closingQty', label: 'Closing Qty', type: 'number' },
          { key: 'soldTaxableValue', label: 'Taxable Sales', type: 'number' }, { key: 'outputSalesTax', label: 'Output GST', type: 'number' },
        ],
        rows,
        totals: { products: rows.length },
      };
    }

    if (variant === 'iris_j') {
      const rows = await queryIrisAnnexJTx(tx, { fromDate: req.fromDate, toDate: req.toDate });

      return {
        engineId: req.engineId, title: 'Supplier Purchases & Input Tax',
        presetName: 'Supplier Purchases & Input Tax',
        basis: req.basis, generatedAt: new Date().toISOString(), emptyReason: rows.length === 0 ? 'empty_period' : 'ok',
        columns: [
          { key: 'supplierCode', label: 'Code', type: 'string' }, { key: 'supplierName', label: 'Supplier', type: 'string' },
          { key: 'ntn', label: 'NTN', type: 'string' }, { key: 'filerStatus', label: 'Filer Status', type: 'string' },
          { key: 'billCount', label: 'Bills', type: 'number' }, { key: 'taxablePurchases', label: 'Taxable Purchases', type: 'number' },
          { key: 'inputSalesTax', label: 'Input GST', type: 'number' }, { key: 'whtWithheld', label: 'WHT Withheld', type: 'number' },
        ],
        rows,
        totals: { suppliers: rows.length },
      };
    }

    if (variant !== 'gst_summary') {
      return gstReport(tx, req, variant);
    }

    const { baseDigits } = await resolveOrgBaseCurrencyTx(tx, req.organizationId);
    const [invRows, billRows] = await Promise.all([
      queryTaxDocumentsTx(tx, 'sales', req),
      queryTaxDocumentsTx(tx, 'purchases', req),
    ]);
    const rows = [...invRows, ...billRows].map(doc => ({
      stream: taxStream(doc.docType, doc.sign), docNumber: doc.docNumber, date: doc.date,
      taxable: minorToNumber(doc.taxable, baseDigits), tax: minorToNumber(doc.tax, baseDigits), total: minorToNumber(doc.total, baseDigits),
    }));
    const outputTax = invRows.reduce((a, i) => a + i.tax, 0n);
    const inputTax = billRows.reduce((a, b) => a + b.tax, 0n);
    const netPayable = minorToNumber(outputTax - inputTax, baseDigits);

    return {
      engineId: req.engineId,
      title: 'GST Return Summary',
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
        outputGst: minorToNumber(outputTax, baseDigits),
        inputGst: minorToNumber(inputTax, baseDigits),
        netPayable,
      },
    };
  }

  if (variant.startsWith('wht_sales_') || variant.startsWith('wht_bills_')) {
    return whtDocumentsReport(tx, req, variant);
  }

  if (variant !== 'wht_summary') {
    return whtSummaryReport(tx, req, variant);
  }

  const { baseDigits } = await resolveOrgBaseCurrencyTx(tx, req.organizationId);
  const [payments, receipts] = await Promise.all([
    queryWithholdingTx(tx, 'supplier', req),
    queryWithholdingTx(tx, 'customer', req),
  ]);
  const register = (entries: typeof payments, side: string) => entries.map(e => ({
    side, voucher: e.voucher, date: e.date, cash: minorToNumber(e.cashMinor, baseDigits), wht: minorToNumber(e.whtMinor, baseDigits),
  }));
  const rows = [...register(payments, 'Supplier WHT (VPW)'), ...register(receipts, 'Customer WHT (SR)')];

  return {
    engineId: req.engineId,
    title: 'Withholding Tax (WHT) Compliance Register',
    presetName: req.presetName ?? 'WHT Deduction and Payment Summary',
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
