import { and, eq } from 'drizzle-orm';
import { computeAgingBuckets } from '@tezaccount/accounting-core';
import { customers, suppliers, type TezAccountTx } from '@tezaccount/db';
import { minorToNumber, resolveReportVariant } from '@tezaccount/shared';
import { todayIsoDate } from '../../infra/tenant-context.js';
import { queryPartyBalancesAsOfTx } from '../ledger/party-ledger.query.js';
import { loadHistoricalOpenDocsTx } from './historical-aging.helper.js';
import type { ReportExecutionResult, ReportRunRequest } from './report-types.js';
import { documentLinksReport } from './document-links-report.js';
import { querySalesRegisterTx } from './sales-register.query.js';
import { runSalesReport } from './sales-report.js';
import { partyStatementReport } from './party-statement-report.js';
import { runPurchaseReport } from './purchase-report.js';
import { runSettlementReport } from './settlement-report.js';
import { reportTable, sumMinor } from './report-table.js';

export async function runSalesAndPurchasesEngine(
  tx: TezAccountTx,
  req: ReportRunRequest,
  hideCost = false
): Promise<ReportExecutionResult> {
  const asOfDate = req.toDate ?? todayIsoDate();
  const variant = resolveReportVariant(req.engineId, req.presetName);

  if (req.engineId === 'sales_register') {
    if (variant === 'sales_opening' || variant.startsWith('sales_recovery_')) {
      const invoices = await querySalesRegisterTx(tx, req, variant === 'sales_opening' ? 'opening_balance' : 'transaction');

      return documentLinksReport(tx, req, variant, invoices.map(i => ({
        ...i, partyId: i.customerId, party: i.customer, date: i.invoiceDate, number: i.invoiceNumber,
      })));
    }

    return runSalesReport(tx, req, variant);
  }

  if (variant.startsWith('receipts_') || variant.startsWith('payments_')) {
    return runSettlementReport(tx, req, variant);
  }

  if (variant.startsWith('bills_') || variant === 'fx_bills_detail') {
    return runPurchaseReport(tx, req, variant);
  }

  if (req.engineId === 'party_statements' && !variant.endsWith('_summary')) {
    return partyStatementReport(tx, req, variant);
  }

  const cust = req.engineId !== 'purchase_payables' && variant !== 'supplier_summary';
  const supp = !hideCost && req.engineId !== 'receivables_aging' && variant !== 'customer_summary';
  const [custRows, suppRows] = await Promise.all([
    cust ? tx.select({ id: customers.id, accountNumber: customers.accountNumber, businessName: customers.businessName }).from(customers)
      .where(and(eq(customers.organizationId, req.organizationId), req.partyId ? eq(customers.id, req.partyId) : undefined))
      .orderBy(customers.accountNumber) : [],
    supp ? tx.select({ id: suppliers.id, accountNumber: suppliers.accountNumber, businessName: suppliers.businessName }).from(suppliers)
      .where(and(eq(suppliers.organizationId, req.organizationId), req.partyId ? eq(suppliers.id, req.partyId) : undefined))
      .orderBy(suppliers.accountNumber) : [],
  ]);

  if (req.engineId === 'receivables_aging' || req.engineId === 'purchase_payables') {
    const isAr = req.engineId === 'receivables_aging';
    const parties = isAr ? custRows : suppRows;
    const histDocs = await loadHistoricalOpenDocsTx(tx, req.organizationId, isAr ? 'customer' : 'supplier', asOfDate);
    const docs = req.partyId ? histDocs.filter(d => d.partyId === req.partyId) : histDocs;
    const grandTotal = sumMinor(docs, d => d.balanceMinor);

    if (variant.endsWith('_detail')) {
      const names = new Map(parties.map(p => [p.id, p.businessName]));
      const rows = docs.sort((a, b) => a.date.localeCompare(b.date) || a.number.localeCompare(b.number) || a.partyId.localeCompare(b.partyId))
        .map(d => ({
          date: d.date, number: d.number, party: names.get(d.partyId) ?? '', dueDate: d.dueDate,
          days: Math.max(0, (Date.parse(asOfDate) - Date.parse(d.dueDate)) / 86400000), balance: minorToNumber(d.balanceMinor),
        }));

      return reportTable(req, [
        { key: 'date', label: 'Date' }, { key: 'number', label: 'Document #' }, { key: 'party', label: 'Party' },
        { key: 'dueDate', label: 'Due Date' }, { key: 'days', label: 'Days Overdue', type: 'number' },
        { key: 'balance', label: 'Open Balance', type: 'number' },
      ], rows, { count: rows.length, grandTotal });
    }

    const docsByParty = new Map<string, Array<{ dueDate: string; balanceMinor: bigint }>>();

    for (const d of docs) {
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
      totals: { parties: rows.length, grandTotal },
    };
  }

  /* GL-true party balances as of asOfDate */
  const [arBalances, apBalances] = await Promise.all([
    cust ? queryPartyBalancesAsOfTx(tx, req.organizationId, 'customer', asOfDate) : new Map<string, bigint>(),
    supp ? queryPartyBalancesAsOfTx(tx, req.organizationId, 'supplier', asOfDate) : new Map<string, bigint>(),
  ]);
  const customerRowsOut = custRows.map((c) => {
    const ar = arBalances.get(c.id) ?? 0n;

    return { role: 'Customer', code: c.accountNumber, party: c.businessName, receivable: minorToNumber(ar), payable: 0, netBalance: minorToNumber(ar) };
  });
  const supplierRowsOut = suppRows.map((s) => {
    const ap = apBalances.get(s.id) ?? 0n;

    return { role: 'Supplier', code: s.accountNumber, party: s.businessName, receivable: 0, payable: minorToNumber(ap), netBalance: -minorToNumber(ap) };
  });
  const rows = [...customerRowsOut, ...supplierRowsOut];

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
