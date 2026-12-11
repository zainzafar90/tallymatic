import { desc } from 'drizzle-orm';
import { computeAgingBuckets } from '@tezaccount/accounting-core';
import { customers, salesInvoices, supplierBills, suppliers, type TezAccountTx } from '@tezaccount/db';
import { CURRENCY_BY_CODE, minorToNumber, resolveReportVariant } from '@tezaccount/shared';
import { todayIsoDate } from '../../infra/tenant-context.js';
import { queryPartyBalancesAsOfTx } from '../ledger/party-ledger.query.js';
import { loadHistoricalOpenDocsTx } from './historical-aging.helper.js';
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

export async function runSalesAndPurchasesEngine(
  tx: TezAccountTx,
  req: ReportRunRequest,
  hideCost = false
): Promise<ReportExecutionResult> {
  const asOfDate = req.toDate ?? todayIsoDate();
  const variant = resolveReportVariant(req.engineId, req.presetName);
  const [allCust, allSupp, allInv, allBills] = await Promise.all([
    tx.select().from(customers),
    tx.select().from(suppliers),
    tx.select().from(salesInvoices).orderBy(desc(salesInvoices.invoiceDate)),
    tx.select().from(supplierBills).orderBy(desc(supplierBills.billDate)),
  ]);
  const partyId = req.partyId;
  const custRows = partyId ? allCust.filter((c) => c.id === partyId) : allCust;
  const suppRows = partyId ? allSupp.filter((s) => s.id === partyId) : allSupp;
  const invRows = partyId ? allInv.filter((i) => i.customerId === partyId) : allInv;
  const billRows = partyId ? allBills.filter((b) => b.supplierId === partyId) : allBills;
  const custById = new Map(custRows.map((c) => [c.id, c.businessName]));
  const suppById = new Map(suppRows.map((s) => [s.id, s.businessName]));

  if (req.engineId === 'sales_register') {
    const filtered = invRows.filter((i) => i.status !== 'voided' && i.origin !== 'opening_balance' && i.reference !== 'OPENING-BALANCE' && inDateRange(i.invoiceDate, req.fromDate, req.toDate));
    const signedTotal = filtered.reduce((a, i) => a + i.totalMinor * (i.docType === 'SC' ? -1n : 1n), 0n);

    if (variant === 'sales_by_customer') {
      const grouped = new Map<string, { customer: string; count: number; sub: bigint; tax: bigint; total: bigint; open: bigint }>();

      for (const i of filtered) {
        const sign = i.docType === 'SC' ? -1n : 1n;
        const prev = grouped.get(i.customerId) ?? { customer: custById.get(i.customerId) ?? 'Customer', count: 0, sub: 0n, tax: 0n, total: 0n, open: 0n };

        grouped.set(i.customerId, {
          customer: prev.customer, count: prev.count + (i.docType === 'SI' ? 1 : 0),
          sub: prev.sub + i.subtotalMinor * sign, tax: prev.tax + i.taxMinor * sign,
          total: prev.total + i.totalMinor * sign, open: prev.open + i.balanceDueMinor * sign,
        });
      }

      const rows = [...grouped.values()].map((g) => ({
        customer: g.customer, invoiceCount: g.count, subtotal: minorToNumber(g.sub),
        tax: minorToNumber(g.tax), total: minorToNumber(g.total), balance: minorToNumber(g.open),
      }));

      return {
        engineId: req.engineId, title: 'Sale Summary (By Customers)',
        presetName: req.presetName ?? 'Sale Summary (By Customers)', basis: req.basis,
        generatedAt: new Date().toISOString(), emptyReason: rows.length === 0 ? 'empty_period' : 'ok',
        columns: [
          { key: 'customer', label: 'Customer', type: 'string' }, { key: 'invoiceCount', label: 'Invoices', type: 'number' },
          { key: 'subtotal', label: 'Subtotal', type: 'number' }, { key: 'tax', label: 'Tax', type: 'number' },
          { key: 'total', label: 'Net Sales', type: 'number' }, { key: 'balance', label: 'Open Balance', type: 'number' },
        ],
        rows,
        totals: { customers: rows.length, total: minorToNumber(signedTotal) },
      };
    }

    const rows = filtered.map((i) => {
      const sign = i.docType === 'SC' ? -1n : 1n;

      return {
        date: i.invoiceDate, docType: i.docType, number: i.invoiceNumber,
        customer: custById.get(i.customerId) ?? 'Customer',
        subtotal: minorToNumber(i.subtotalMinor * sign), tax: minorToNumber(i.taxMinor * sign),
        total: minorToNumber(i.totalMinor * sign), balance: minorToNumber(i.balanceDueMinor * sign), status: i.status,
      };
    });

    return {
      engineId: req.engineId, title: 'Sales & Credit Notes Register',
      presetName: req.presetName ?? 'Sale Invoices/Credits (By Date)', basis: req.basis,
      generatedAt: new Date().toISOString(), emptyReason: rows.length === 0 ? 'empty_period' : 'ok',
      columns: [
        { key: 'date', label: 'Date', type: 'string' }, { key: 'docType', label: 'Type', type: 'string' },
        { key: 'number', label: 'Invoice #', type: 'string' }, { key: 'customer', label: 'Customer', type: 'string' },
        { key: 'subtotal', label: 'Subtotal', type: 'number' }, { key: 'tax', label: 'Tax', type: 'number' },
        { key: 'total', label: 'Total', type: 'number' }, { key: 'balance', label: 'Open Balance', type: 'number' },
        { key: 'status', label: 'Status', type: 'string' },
      ],
      rows,
      totals: { count: rows.length, total: minorToNumber(signedTotal) },
    };
  }

  if (req.engineId === 'purchase_payables' && (variant === 'bills_by_supplier' || variant === 'fx_bills_detail')) {
    const fxOnly = variant === 'fx_bills_detail' || (req.presetName ?? '').toLowerCase().includes('fx');
    const filtered = billRows.filter(
      (b) => b.status !== 'voided' && b.origin !== 'opening_balance' && inDateRange(b.billDate, req.fromDate, req.toDate) && (!fxOnly || b.currencyCode !== 'PKR')
    );
    const rows = filtered.map((b) => {
      const sign = b.docType === 'VC' ? -1n : 1n;

      return {
        date: b.billDate, docType: b.docType, number: b.billNumber,
        supplier: suppById.get(b.supplierId) ?? 'Supplier', currency: b.currencyCode,
        rate: Number(b.exchangeRate), foreignTotal: minorToNumber((b.totalTxnMinor || b.totalMinor) * sign, CURRENCY_BY_CODE.get(b.currencyCode.toUpperCase())?.minorDigits ?? 2),
        total: minorToNumber(b.totalMinor * sign), balance: minorToNumber(b.balanceDueMinor * sign),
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
        { key: 'currency', label: 'Currency', type: 'string' }, { key: 'rate', label: 'FX Rate', type: 'number' },
        { key: 'foreignTotal', label: 'Foreign Total', type: 'number' }, { key: 'total', label: 'Base Total', type: 'number' },
        { key: 'balance', label: 'Open Base', type: 'number' }, { key: 'shipmentRef', label: 'Shipment', type: 'string' },
        { key: 'status', label: 'Status', type: 'string' },
      ],
      rows,
      totals: { count: rows.length },
    };
  }

  if (req.engineId === 'receivables_aging' || req.engineId === 'purchase_payables') {
    const isAr = req.engineId === 'receivables_aging';
    const parties = isAr ? custRows : suppRows;
    const histDocs = await loadHistoricalOpenDocsTx(tx, req.organizationId, isAr ? 'customer' : 'supplier', asOfDate);
    const docsByParty = new Map<string, Array<{ dueDate: string; balanceMinor: bigint }>>();

    for (const d of histDocs) {
      const arr = docsByParty.get(d.partyId) ?? [];

      arr.push({ dueDate: d.dueDate, balanceMinor: d.balanceMinor });
      docsByParty.set(d.partyId, arr);
    }

    const rows = parties
      .map((party) => {
        const b = computeAgingBuckets(docsByParty.get(party.id) ?? [], asOfDate);

        return {
          account: party.accountNumber, party: party.businessName,
          current: minorToNumber(b.currentMinor), d1To30: minorToNumber(b.d1To30Minor),
          d31To60: minorToNumber(b.d31To60Minor), d61To90: minorToNumber(b.d61To90Minor),
          d90Plus: minorToNumber(b.d90PlusMinor), total: minorToNumber(b.totalMinor),
        };
      })
      .filter((r) => r.total > 0);

    return {
      engineId: req.engineId,
      title: isAr ? `Aged Debtors Summary (As of ${asOfDate})` : `Aged Creditors Summary (As of ${asOfDate})`,
      titleParams: { asOf: asOfDate },
      presetName: req.presetName ?? (isAr ? 'Aged Debtors Summary' : 'Aged Creditors Summary'),
      basis: req.basis, generatedAt: new Date().toISOString(), emptyReason: rows.length === 0 ? 'empty_period' : 'ok',
      columns: [
        { key: 'account', label: 'Account #', type: 'string' }, { key: 'party', label: isAr ? 'Customer' : 'Supplier', type: 'string' },
        { key: 'current', label: 'Current', type: 'number' }, { key: 'd1To30', label: '1-30 Days', type: 'number' },
        { key: 'd31To60', label: '31-60 Days', type: 'number' }, { key: 'd61To90', label: '61-90 Days', type: 'number' },
        { key: 'd90Plus', label: '90+ Days', type: 'number' }, { key: 'total', label: 'Total Open', type: 'number' },
      ],
      rows,
      totals: { parties: rows.length, grandTotal: Number(rows.reduce((a, r) => a + r.total, 0).toFixed(2)) },
    };
  }

  /* GL-true party balances as of asOfDate */
  const [arBalances, apBalances] = await Promise.all([
    queryPartyBalancesAsOfTx(tx, req.organizationId, 'customer', asOfDate),
    queryPartyBalancesAsOfTx(tx, req.organizationId, 'supplier', asOfDate),
  ]);
  const customerRowsOut = custRows.map((c) => {
    const ar = arBalances.get(c.id) ?? 0n;

    return { role: 'Customer', code: c.accountNumber, party: c.businessName, receivable: minorToNumber(ar), payable: 0, netBalance: minorToNumber(ar) };
  });
  const supplierRowsOut = suppRows.map((s) => {
    const ap = apBalances.get(s.id) ?? 0n;

    return { role: 'Supplier', code: s.accountNumber, party: s.businessName, receivable: 0, payable: minorToNumber(ap), netBalance: -minorToNumber(ap) };
  });
  let rows = hideCost ? customerRowsOut : [...customerRowsOut, ...supplierRowsOut];

  if (variant === 'customer_summary' || hideCost) {
    rows = customerRowsOut;
  } else if (variant === 'supplier_summary') {
    rows = supplierRowsOut;
  }

  return {
    engineId: req.engineId, title: `Party Balances Statement (As of ${asOfDate})`, titleParams: { asOf: asOfDate },
    presetName: req.presetName ?? 'Combined Account Balances Summary', basis: req.basis,
    generatedAt: new Date().toISOString(), emptyReason: rows.length === 0 ? 'empty_period' : 'ok',
    columns: [
      { key: 'role', label: 'Role', type: 'string' }, { key: 'code', label: 'Code', type: 'string' },
      { key: 'party', label: 'Party Name', type: 'string' }, { key: 'receivable', label: 'Receivable (AR)', type: 'number' },
      { key: 'payable', label: 'Payable (AP)', type: 'number' }, { key: 'netBalance', label: 'Net Position', type: 'number' },
    ],
    rows,
    totals: { parties: rows.length },
  };
}
