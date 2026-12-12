import { groupDetailRows } from './report-groups.js';
import { masterFieldFilter } from './master-field-filter.js';
import { and, eq } from 'drizzle-orm';
import { computeAgingBuckets } from '@tezaccount/accounting-core';
import { customers, suppliers, type TezAccountTx } from '@tezaccount/db';
import { minorToNumber, resolveReportVariant } from '@tezaccount/shared';
import { ForbiddenError } from '../../infra/errors.js';
import { todayIsoDate } from '../../infra/tenant-context.js';
import { resolveOrgBaseCurrencyTx } from '../fx/fx-context.helper.js';
import { queryPartyBalancesAsOfTx } from '../ledger/party-ledger.query.js';
import { loadHistoricalOpenDocsTx } from './historical-aging.helper.js';
import type { ReportExecutionResult, ReportRunRequest } from './report-types.js';
import { documentLinksReport } from './document-links-report.js';
import { querySalesRegisterTx } from './sales-register.query.js';
import { runSalesReport } from './sales-report.js';
import { partyCheques } from './party-cheques.query.js';
import { statementGroups } from './party-activity.query.js';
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

  if (variant === 'recovery_comparative' || variant.startsWith('receipts_') || variant.startsWith('payments_')) {
    return runSettlementReport(tx, req, variant);
  }

  if (variant.startsWith('bills_') || variant === 'fx_bills_detail') {
    return runPurchaseReport(tx, req, variant);
  }

  if (req.engineId === 'party_statements' && !variant.endsWith('_summary')) {
    if (hideCost && variant.startsWith('combined_')) {
      throw new ForbiddenError('Cost and margin reports are restricted by role or member policy');
    }

    return partyStatementReport(tx, req, variant);
  }

  if (req.engineId === 'receivables_aging' || req.engineId === 'purchase_payables') {
    const { baseDigits } = await resolveOrgBaseCurrencyTx(tx, req.organizationId);
    const isAr = req.engineId === 'receivables_aging';
    const p = isAr ? customers : suppliers;
    const parties = !isAr && hideCost ? [] : await tx.select({ id: p.id, accountNumber: p.accountNumber, businessName: p.businessName }).from(p)
      .where(and(eq(p.organizationId, req.organizationId), masterFieldFilter(p.customFields, req), req.partyId ? eq(p.id, req.partyId) : undefined))
      .orderBy(p.accountNumber);
    const histDocs = await loadHistoricalOpenDocsTx(tx, req.organizationId, isAr ? 'customer' : 'supplier', asOfDate);
    const included = new Set(parties.map(p => p.id));
    const docs = histDocs.filter(d => included.has(d.partyId));
    const grandTotal = sumMinor(docs, d => d.balanceMinor, baseDigits);

    if (variant.endsWith('_detail')) {
      const codes = new Map(parties.map(p => [p.id, p.accountNumber]));
      const names = new Map(parties.map(p => [p.id, p.businessName]));
      const rows = docs.sort((a, b) => a.date.localeCompare(b.date) || a.number.localeCompare(b.number) || a.partyId.localeCompare(b.partyId))
        .map(d => ({
          date: d.date, number: d.number, party: names.get(d.partyId) ?? '', dueDate: d.dueDate,
          days: Math.max(0, (Date.parse(asOfDate) - Date.parse(d.dueDate)) / 86400000), balance: minorToNumber(d.balanceMinor, baseDigits),
        }));

      return groupDetailRows(req, reportTable(req, [
        { key: 'date', label: 'Date' }, { key: 'number', label: 'Document #' }, { key: 'party', label: 'Party' },
        { key: 'dueDate', label: 'Due Date' }, { key: 'days', label: 'Days Overdue', type: 'number' },
        { key: 'balance', label: 'Open Balance', type: 'number' },
      ], rows, { count: rows.length, grandTotal }), docs,
      d => ({ key: d.partyId, label: codes.get(d.partyId) ?? '', amount: d.balanceMinor, scale: baseDigits }), 'balance');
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
          current: minorToNumber(b.currentMinor, baseDigits), d1To30: minorToNumber(b.d1To30Minor, baseDigits),
          d31To60: minorToNumber(b.d31To60Minor, baseDigits), d61To90: minorToNumber(b.d61To90Minor, baseDigits),
          d90Plus: minorToNumber(b.d90PlusMinor, baseDigits), total: minorToNumber(b.totalMinor, baseDigits),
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

  const parties = (await statementGroups(tx, req, variant, hideCost)).flat();
  const { baseDigits } = await resolveOrgBaseCurrencyTx(tx, req.organizationId);
  const rows: ReportExecutionResult['rows'] = [];
  const cheques = await partyCheques(tx, req, variant, baseDigits);
  let net = 0n;

  for (const role of ['customer', 'supplier'] as const) {
    const members = parties.filter(p => p.role === role);

    if (!members.length) {
      continue;
    }

    const ids = members.length <= 10000 ? members.map(p => p.id) : undefined;
    const balances = await queryPartyBalancesAsOfTx(tx, req.organizationId, role, asOfDate, ids);
    const customer = role === 'customer';

    for (const p of members) {
      const balance = balances.get(p.id) ?? 0n;

      if (req.excludeZero && balance === 0n) {
        continue;
      }

      const amount = minorToNumber(balance, baseDigits);

      net += customer ? balance : -balance;
      rows.push({
        role: customer ? 'Customer' : 'Supplier', code: p.account, party: p.party,
        ...cheques.values([p]),
        receivable: customer ? amount : 0, payable: customer ? 0 : amount, netBalance: customer ? amount : -amount,
      });
    }
  }

  return {
    engineId: req.engineId, title: `Party Balances Statement (As of ${asOfDate})`, titleParams: { asOf: asOfDate },
    presetName: req.presetName ?? 'Combined Account Balances Summary', basis: req.basis,
    generatedAt: new Date().toISOString(), emptyReason: rows.length === 0 ? 'empty_period' : 'ok',
    columns: [
      { key: 'role', label: 'Role', type: 'string' }, { key: 'code', label: 'Code', type: 'string' },
      { key: 'party', label: 'Party Name', type: 'string' }, { key: 'receivable', label: 'Receivable (AR)', type: 'number' },
      { key: 'payable', label: 'Payable (AP)', type: 'number' }, { key: 'netBalance', label: 'Net Position', type: 'number' },
      ...cheques.columns,
    ],
    rows,
    totals: variant === 'combined_summary' ? { parties: rows.length, grandTotal: minorToNumber(net, baseDigits) } : { parties: rows.length },
  };
}
