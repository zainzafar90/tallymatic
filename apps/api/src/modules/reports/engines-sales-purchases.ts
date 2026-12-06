import { desc } from 'drizzle-orm';
import { computeAgingBuckets } from '@tallymatic/accounting-core';
import { customers, salesInvoices, supplierBills, suppliers, type TallymaticTx } from '@tallymatic/db';
import { minorToNumber } from '@tallymatic/shared';
import { todayIsoDate } from '../../infra/tenant-context.js';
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
  tx: TallymaticTx,
  req: ReportRunRequest
): Promise<ReportExecutionResult> {
  const today = req.toDate ?? todayIsoDate();
  const [custRows, suppRows, invRows, billRows] = await Promise.all([
    tx.select().from(customers),
    tx.select().from(suppliers),
    tx.select().from(salesInvoices).orderBy(desc(salesInvoices.invoiceDate)),
    tx.select().from(supplierBills).orderBy(desc(supplierBills.billDate)),
  ]);
  const custById = new Map(custRows.map((c) => [c.id, c.businessName]));

  if (req.engineId === 'sales_register') {
    const filtered = invRows.filter((i) => i.status !== 'voided' && inDateRange(i.invoiceDate, req.fromDate, req.toDate));
    const rows = filtered.map((i) => {
      const sign = i.docType === 'SC' ? -1n : 1n;

      return {
        date: i.invoiceDate,
        docType: i.docType,
        number: i.invoiceNumber,
        customer: custById.get(i.customerId) ?? 'Customer',
        subtotal: minorToNumber(i.subtotalMinor * sign),
        tax: minorToNumber(i.taxMinor * sign),
        total: minorToNumber(i.totalMinor * sign),
        balance: minorToNumber(i.balanceDueMinor * sign),
        status: i.status,
      };
    });
    const signedTotal = filtered.reduce((a, i) => a + i.totalMinor * (i.docType === 'SC' ? -1n : 1n), 0n);

    return {
      engineId: req.engineId,
      title: 'Sales & Credit Notes Register',
      presetName: req.presetName ?? 'Sale Invoices/Credits (By Date)',
      basis: req.basis,
      generatedAt: new Date().toISOString(),
      emptyReason: rows.length === 0 ? 'empty_period' : 'ok',
      columns: [
        { key: 'date', label: 'Date', type: 'string' },
        { key: 'docType', label: 'Type', type: 'string' },
        { key: 'number', label: 'Invoice #', type: 'string' },
        { key: 'customer', label: 'Customer', type: 'string' },
        { key: 'subtotal', label: 'Subtotal', type: 'number' },
        { key: 'tax', label: 'Tax', type: 'number' },
        { key: 'total', label: 'Total', type: 'number' },
        { key: 'balance', label: 'Open Balance', type: 'number' },
        { key: 'status', label: 'Status', type: 'string' },
      ],
      rows,
      totals: { count: rows.length, total: minorToNumber(signedTotal) },
    };
  }

  if (req.engineId === 'receivables_aging' || req.engineId === 'purchase_payables') {
    const isAr = req.engineId === 'receivables_aging';
    const parties = isAr ? custRows : suppRows;
    const rows = parties
      .map((party) => {
        const openDocs = isAr
          ? invRows
              .filter((i) => i.docType === 'SI' && i.status !== 'voided' && i.customerId === party.id && i.balanceDueMinor > 0n && i.invoiceDate <= today)
              .map((i) => ({ dueDate: i.dueDate, balanceMinor: i.balanceDueMinor }))
          : billRows
              .filter((b) => b.docType === 'VI' && b.status !== 'voided' && b.supplierId === party.id && b.balanceDueMinor > 0n && b.billDate <= today)
              .map((b) => ({ dueDate: b.dueDate, balanceMinor: b.balanceDueMinor }));
        const b = computeAgingBuckets(openDocs, today);

        return {
          account: party.accountNumber,
          party: party.businessName,
          current: minorToNumber(b.currentMinor),
          d1To30: minorToNumber(b.d1To30Minor),
          d31To60: minorToNumber(b.d31To60Minor),
          d61To90: minorToNumber(b.d61To90Minor),
          d90Plus: minorToNumber(b.d90PlusMinor),
          total: minorToNumber(b.totalMinor),
        };
      })
      .filter((r) => r.total > 0);

    return {
      engineId: req.engineId,
      title: isAr ? 'Aged Debtors Summary' : 'Aged Creditors Summary',
      presetName: req.presetName ?? (isAr ? 'Aged Debtors Summary' : 'Aged Creditors Summary'),
      basis: req.basis,
      generatedAt: new Date().toISOString(),
      emptyReason: rows.length === 0 ? 'empty_period' : 'ok',
      columns: [
        { key: 'account', label: 'Account #', type: 'string' },
        { key: 'party', label: isAr ? 'Customer' : 'Supplier', type: 'string' },
        { key: 'current', label: 'Current', type: 'number' },
        { key: 'd1To30', label: '1-30 Days', type: 'number' },
        { key: 'd31To60', label: '31-60 Days', type: 'number' },
        { key: 'd61To90', label: '61-90 Days', type: 'number' },
        { key: 'd90Plus', label: '90+ Days', type: 'number' },
        { key: 'total', label: 'Total Open', type: 'number' },
      ],
      rows,
      totals: { parties: rows.length, grandTotal: Number(rows.reduce((a, r) => a + r.total, 0).toFixed(2)) },
    };
  }

  const rows = [
    ...custRows.map((c) => {
      const ar = invRows
        .filter((i) => i.status !== 'voided' && i.customerId === c.id)
        .reduce((a, i) => a + (i.docType === 'SC' ? -i.balanceDueMinor : i.balanceDueMinor), 0n);

      return { role: 'Customer', code: c.accountNumber, party: c.businessName, receivable: minorToNumber(ar), payable: 0, netBalance: minorToNumber(ar) };
    }),
    ...suppRows.map((s) => {
      const ap = billRows
        .filter((b) => b.status !== 'voided' && b.supplierId === s.id)
        .reduce((a, b) => a + (b.docType === 'VC' ? -b.balanceDueMinor : b.balanceDueMinor), 0n);

      return { role: 'Supplier', code: s.accountNumber, party: s.businessName, receivable: 0, payable: minorToNumber(ap), netBalance: -minorToNumber(ap) };
    }),
  ];

  return {
    engineId: req.engineId,
    title: 'Combined Customer & Supplier Statement',
    presetName: req.presetName ?? 'Combined Account Balances Summary',
    basis: req.basis,
    generatedAt: new Date().toISOString(),
    emptyReason: rows.length === 0 ? 'empty_period' : 'ok',
    columns: [
      { key: 'role', label: 'Role', type: 'string' },
      { key: 'code', label: 'Code', type: 'string' },
      { key: 'party', label: 'Party Name', type: 'string' },
      { key: 'receivable', label: 'Receivable (AR)', type: 'number' },
      { key: 'payable', label: 'Payable (AP)', type: 'number' },
      { key: 'netBalance', label: 'Net Position', type: 'number' },
    ],
    rows,
    totals: { parties: rows.length },
  };
}
