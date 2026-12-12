import { matchesSelection } from './report-selection.js';
import { masterFieldFilter } from './master-field-filter.js';
import { and, desc, eq, inArray, ne, notInArray } from 'drizzle-orm';
import { supplierBills as b, suppliers, type TezAccountTx } from '@tezaccount/db';
import { CURRENCY_BY_CODE, minorToNumber } from '@tezaccount/shared';
import { resolveOrgBaseCurrencyTx } from '../fx/fx-context.helper.js';
import { listNumberRange } from '../../infra/list-range.helper.js';
import { billItemsReport } from './bill-items-report.js';
import { documentLinksReport } from './document-links-report.js';
import { documentSummary, outstandingDocuments } from './document-summary.js';
import { reportPeriod, sumMinor } from './report-table.js';
import type { ReportExecutionResult, ReportRunRequest } from './report-types.js';

export async function runPurchaseReport(tx: TezAccountTx, req: ReportRunRequest, variant: string): Promise<ReportExecutionResult> {
  const fxOnly = variant === 'fx_bills_detail';
  const byDate = variant === 'bills_by_date';
  const { baseCurrency, baseDigits } = await resolveOrgBaseCurrencyTx(tx, req.organizationId);
  const money = (minor: bigint) => minorToNumber(minor, baseDigits);
  const bySupplier = variant.endsWith('_supplier') || variant === 'bills_summary';
  const order = [desc(b.billDate), desc(b.createdAt), b.id];
  const filtered = await tx.select({
    id: b.id, reference: b.reference, party: suppliers.businessName, account: suppliers.accountNumber, partyId: suppliers.id, number: b.billNumber, date: b.billDate,
    dueDate: b.dueDate, docType: b.docType, status: b.status,
    currencyCode: b.currencyCode, exchangeRate: b.exchangeRate, totalTxnMinor: b.totalTxnMinor, shipmentRef: b.shipmentRef,
    subtotalMinor: b.subtotalMinor, taxMinor: b.taxMinor, totalMinor: b.totalMinor, balanceDueMinor: b.balanceDueMinor,
  }).from(b).innerJoin(suppliers, and(eq(suppliers.organizationId, req.organizationId), eq(suppliers.id, b.supplierId)))
    .where(and(
      eq(b.organizationId, req.organizationId), eq(b.origin, variant === 'bills_opening' ? 'opening_balance' : 'transaction'), notInArray(b.status, ['voided', 'draft', 'pending_approval']),
      req.partyId ? eq(b.supplierId, req.partyId) : undefined, req.supplierIds ? inArray(b.supplierId, req.supplierIds) : undefined,
      masterFieldFilter(suppliers.customFields, req), matchesSelection(b.docType, req.docType, req.docTypes),
      fxOnly ? ne(b.currencyCode, baseCurrency) : undefined,
      reportPeriod(b.billDate, req), listNumberRange(b.billNumber, req.numberFrom, req.numberTo)
    )).orderBy(...(bySupplier ? [suppliers.businessName, suppliers.id, ...order] : order));

  if (variant.startsWith('bills_detail') || variant.startsWith('bills_products_')) {
    return billItemsReport(tx, req, variant, filtered, baseDigits);
  }

  if (variant.startsWith('bills_payment_') || variant === 'bills_opening') {
    return documentLinksReport(tx, req, variant, filtered, baseDigits);
  }

  if (variant === 'bills_daily' || variant === 'bills_summary') {
    return documentSummary(req, filtered, bySupplier, baseDigits);
  }

  if (variant === 'bills_unpaid' || variant === 'bills_partial') {
    return outstandingDocuments(req, filtered, variant === 'bills_partial', baseDigits);
  }

  const rows = filtered.map((b) => {
    const sign = b.docType === 'VC' ? -1n : 1n;

    return {
      date: b.date, docType: b.docType, number: b.number,
      ...byDate ? { dueDate: b.dueDate, subtotal: money(b.subtotalMinor * sign), tax: money(b.taxMinor * sign) } : {},
      supplier: b.party, currency: b.currencyCode,
      rate: Number(b.exchangeRate), foreignTotal: minorToNumber((b.totalTxnMinor || b.totalMinor) * sign, CURRENCY_BY_CODE.get(b.currencyCode.toUpperCase())?.minorDigits ?? 2),
      total: money(b.totalMinor * sign), balance: money(b.balanceDueMinor * sign),
      shipmentRef: b.shipmentRef ?? '-', status: b.status,
    };
  });

  return {
    engineId: req.engineId, title: fxOnly ? 'FX Bills & Credits Detail' : 'Purchase Bills & Credit Notes Register',
    presetName: req.presetName ?? 'Purchase Bills/Credits (By Supplier)', basis: req.basis,
    generatedAt: new Date().toISOString(), emptyReason: rows.length === 0 ? 'empty_period' : 'ok',
    columns: [
      { key: 'date', label: 'Date', type: 'string' }, { key: 'docType', label: 'Type', type: 'string' },
      { key: 'number', label: 'Bill #', type: 'string' }, { key: 'supplier', label: 'Supplier', type: 'string' },
      ...byDate ? [{ key: 'dueDate', label: 'Due Date' }, { key: 'subtotal', label: 'Subtotal', type: 'number' as const },
        { key: 'tax', label: 'Tax', type: 'number' as const }] : [],
      { key: 'currency', label: 'Currency', type: 'string' }, { key: 'rate', label: 'FX Rate', type: 'number' },
      { key: 'foreignTotal', label: 'Foreign Total', type: 'number' }, { key: 'total', label: 'Base Total', type: 'number' },
      { key: 'balance', label: 'Open Base', type: 'number' }, { key: 'shipmentRef', label: 'Shipment', type: 'string' },
      { key: 'status', label: 'Status', type: 'string' },
    ],
    rows,
    totals: { count: rows.length, total: sumMinor(filtered, b => b.docType === 'VC' ? -b.totalMinor : b.totalMinor, baseDigits) },
  };
}
