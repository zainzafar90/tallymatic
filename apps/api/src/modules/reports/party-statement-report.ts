import { matchesSelection } from './report-selection.js';
import { masterFieldFilter } from './master-field-filter.js';
import { and, eq } from 'drizzle-orm';
import { customers, type TezAccountTx } from '@tezaccount/db';
import { minorToNumber, toMinor } from '@tezaccount/shared';
import { todayIsoDate } from '../../infra/tenant-context.js';
import { resolveOrgBaseCurrencyTx } from '../fx/fx-context.helper.js';
import { loadHistoricalOpenDocsTx } from './historical-aging.helper.js';
import { partyCheques } from './party-cheques.query.js';
import { partyActivity, statementParties } from './party-activity.query.js';
import { groupRows, reportTable } from './report-table.js';
import { querySalesLinesTx } from './sales-register.query.js';
import type { ReportExecutionResult, ReportRunRequest } from './report-types.js';

const partyColumns = [{ key: 'account', label: 'Account #' }, { key: 'party', label: 'Party' }];
const date = { key: 'date', label: 'Date' };
const balance = { key: 'balance', label: 'Balance', type: 'number' } as const;

async function outstanding(tx: TezAccountTx, req: ReportRunRequest, digits: number) {
  const docs = await loadHistoricalOpenDocsTx(tx, req.organizationId, 'customer', req.toDate ?? todayIsoDate());
  const parties = await tx.select({ id: customers.id, party: customers.businessName, account: customers.accountNumber })
    .from(customers).where(and(eq(customers.organizationId, req.organizationId), masterFieldFilter(customers.customFields, req), matchesSelection(customers.id, req.partyId, req.customerIds)))
    .orderBy(customers.accountNumber);
  const ordered = docs.filter(d => !req.fromDate || d.date >= req.fromDate)
    .sort((a, b) => a.date.localeCompare(b.date) || a.number.localeCompare(b.number));
  const groups = new Map(groupRows(ordered, d => d.partyId).map(g => [g[0].partyId, g]));
  let grand = 0n;
  const rows = parties.flatMap(({ id, account, party }) => {
    let running = 0n;

    return (groups.get(id) ?? []).map(d => {
      running += d.balanceMinor;
      grand += d.balanceMinor;

      return { account, party, date: d.date, number: d.number, dueDate: d.dueDate,
        amount: minorToNumber(d.balanceMinor, digits), balance: minorToNumber(running, digits) };
    });
  });

  return reportTable(req, [
    ...partyColumns, date, { key: 'number', label: 'Document #' }, { key: 'dueDate', label: 'Due Date' },
    { key: 'amount', label: 'Open Balance', type: 'number' }, balance,
  ], rows, { count: rows.length, grandTotal: minorToNumber(grand, digits) });
}

const itemColumns = [
  { key: 'code', label: 'Code' }, { key: 'description', label: 'Description' },
  { key: 'qty', label: 'Qty', type: 'number' }, { key: 'amount', label: 'Line Amount', type: 'number' },
] as const;
const postingColumns = [
  { key: 'brought', label: 'Brought Forward', type: 'number' },
  { key: 'debit', label: 'Debit', type: 'number' }, { key: 'credit', label: 'Credit', type: 'number' },
] as const;

async function invoiceStatement(tx: TezAccountTx, req: ReportRunRequest, digits: number) {
  const lines = await querySalesLinesTx(tx, req);
  const groups = groupRows(lines, l => l.customerId).sort(([a], [b]) => a.account.localeCompare(b.account));
  let grand = 0n;
  const rows = groups.flatMap(group => {
    const sorted = group.sort((a, b) => a.date.localeCompare(b.date) || a.number.localeCompare(b.number) || a.line - b.line);
    let running = 0n;

    return sorted.map(line => {
      const sign = line.docType === 'SC' ? -1n : 1n;
      const amount = line.total * sign;

      running += amount;
      grand += amount;

      return {
        account: line.account, party: line.customer, date: line.date, type: line.docType, number: line.number,
        code: line.code, description: line.product, qty: minorToNumber(toMinor(line.qty, 4) * sign, 4),
        amount: minorToNumber(amount, digits), balance: minorToNumber(running, digits),
      };
    });
  });

  return reportTable(req, [
    ...partyColumns, date, { key: 'type', label: 'Type' }, { key: 'number', label: 'Invoice #' }, ...itemColumns,
    { key: 'balance', label: 'Net Sales', type: 'number' },
  ], rows, { lines: rows.length, grandTotal: minorToNumber(grand, digits) });
}

export async function partyStatementReport(tx: TezAccountTx, req: ReportRunRequest, variant: string) {
  if (variant.endsWith('_directory')) {
    const parties = await statementParties(tx, req, variant === 'customer_directory' ? 'customer' : 'supplier');

    return reportTable(req, [
      ...partyColumns, { key: 'contact', label: 'Contact' }, { key: 'phone', label: 'Phone' },
      { key: 'currency', label: 'Currency' }, { key: 'days', label: 'Term Days', type: 'number' }, { key: 'status', label: 'Status' },
    ], parties.map(({ account, party, contact, phone, currency, days, status }) => ({
      account, party, contact, phone, currency, days, status,
    })), { parties: parties.length });
  }

  const { baseDigits } = await resolveOrgBaseCurrencyTx(tx, req.organizationId);

  if (variant === 'customer_outstanding') {
    return outstanding(tx, req, baseDigits);
  }

  if (variant === 'customer_invoice_statement_detail') {
    return invoiceStatement(tx, req, baseDigits);
  }

  const amount = (v: bigint) => minorToNumber(v, baseDigits);
  const cheques = await partyCheques(tx, req, variant, baseDigits);
  const groups = await partyActivity(tx, req, variant);
  const detail = variant.endsWith('_detail');
  const combined = variant.startsWith('combined_');
  const summary = variant.endsWith('_activity');
  const direction = variant.startsWith('supplier_') ? -1n : 1n;
  const rows: ReportExecutionResult['rows'] = [];
  let debit = 0n;
  let credit = 0n;
  let closing = 0n;

  for (const { party, account, brought, entries, members } of groups) {
    const opening = !combined || summary || req.includeOpening ? brought : 0n;
    const dr = entries.reduce((sum, e) => sum + e.debit, 0n);
    const cr = entries.reduce((sum, e) => sum + e.credit, 0n);
    const movement = (dr - cr) * direction;
    const total = opening + movement;

    if ((req.activityRows === 'moving' && !entries.length) || (req.activityRows === 'nonzero' && !total)) {
      continue;
    }

    const pending = cheques.values(members);

    debit += dr;
    credit += cr;
    closing += total;

    if (summary) {
      rows.push({
        ...pending, account, party, brought: amount(opening), debit: amount(dr), credit: amount(cr), movement: amount(movement), balance: amount(total),
      });
      continue;
    }

    const start = rows.length;
    const group = (): ReportExecutionResult['rows'][number] => combined
      ? { groupLabel: account, groupTotal: rows.length === start ? amount(total) : null } : {};
    let running = opening;

    if (running || (!entries.length && Object.values(pending).some(Boolean))) {
      rows.push({
        ...group(), ...combined ? { role: null } : {},
        account, party, date: req.fromDate ?? null, brought: amount(running), balance: amount(running),
        number: null, type: null, reference: null, debit: null, credit: null,
        ...detail ? { code: null, description: null, qty: null, amount: null } : {},
      });
    }

    for (const entry of entries) {
      running += (entry.debit - entry.credit) * direction;

      const sign = entry.docType === 'SC' || entry.docType === 'VC' ? -1n : 1n;
      const details = entry.items ?? [null];
      const role = entry.party.role === 'customer' ? 'Customer' : 'Supplier';

      details.forEach((item, i) => {
        rows.push({
          ...group(), ...combined ? { role } : {}, account: entry.party.account, party: entry.party.party,
          brought: null, date: entry.date, number: entry.number, type: entry.type, reference: entry.reference,
          debit: i ? null : amount(entry.debit), credit: i ? null : amount(entry.credit), balance: i ? null : amount(running),
          ...detail ? {
            code: item?.code ?? null, description: item?.product ?? null,
            qty: item?.qty == null ? null : minorToNumber(item.qty * sign, 4), amount: item ? amount(item.amount * sign) : null,
          } : {},
        });
      });
    }

    if (rows[start] && req.includePdc) {
      Object.assign(rows[start], pending);
    }
  }

  const totals = { debit: amount(debit), credit: amount(credit), grandTotal: amount(closing) };

  if (summary) {
    return reportTable(req, [
      ...partyColumns, ...postingColumns, { key: 'movement', label: 'Net Movement', type: 'number' }, balance, ...cheques.columns,
    ], rows, totals);
  }

  return reportTable(req, [
    ...combined ? [{ key: 'groupLabel', label: 'Group' }, { key: 'groupTotal', label: 'Group Balance', type: 'number' as const },
      { key: 'role', label: 'Role' }] : [],
    ...partyColumns, date, { key: 'type', label: 'Type' }, { key: 'number', label: 'Voucher #' },
    { key: 'reference', label: 'Reference' }, ...postingColumns, balance, ...detail ? itemColumns : [], ...cheques.columns,
  ], rows, totals);
}
