import { and, eq, inArray, sql } from 'drizzle-orm';
import {
  accounts, customers, journalEntries as j, journalLines as l, salesInvoices, supplierBills, suppliers, type TezAccountTx,
} from '@tezaccount/db';
import { minorToNumber } from '@tezaccount/shared';
import { todayIsoDate } from '../../infra/tenant-context.js';
import { controlCodesFor, queryPartyBalancesAsOfTx } from '../ledger/party-balances.query.js';
import { loadHistoricalOpenDocsTx } from './historical-aging.helper.js';
import { reportItemsTx } from './report-items.query.js';
import { groupRows, reportPeriod, reportTable } from './report-table.js';
import type { ReportExecutionResult, ReportRunRequest } from './report-types.js';

const partyColumns = [{ key: 'account', label: 'Account #' }, { key: 'party', label: 'Party' }];
const date = { key: 'date', label: 'Date' };
const balance = { key: 'balance', label: 'Balance', type: 'number' } as const;

async function outstanding(tx: TezAccountTx, req: ReportRunRequest) {
  const docs = await loadHistoricalOpenDocsTx(tx, req.organizationId, 'customer', req.toDate ?? todayIsoDate());
  const parties = await tx.select({ id: customers.id, party: customers.businessName, account: customers.accountNumber })
    .from(customers).where(and(eq(customers.organizationId, req.organizationId), req.partyId ? eq(customers.id, req.partyId) : undefined))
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
        amount: minorToNumber(d.balanceMinor), balance: minorToNumber(running) };
    });
  });

  return reportTable(req, [
    ...partyColumns, date, { key: 'number', label: 'Document #' }, { key: 'dueDate', label: 'Due Date' },
    { key: 'amount', label: 'Open Balance', type: 'number' }, balance,
  ], rows, { count: rows.length, grandTotal: minorToNumber(grand) });
}

async function vouchers(tx: TezAccountTx, req: ReportRunRequest, customer: boolean) {
  const org = req.organizationId;
  const role = customer ? 'customer' : 'supplier';
  const doc = customer ? salesInvoices : supplierBills;

  return tx.select({
    partyId: l.partyId, date: j.entryDate, type: j.voucherType, number: j.voucherNo, reference: j.reference,
    docId: doc.id, docType: doc.docType, debit: sql`sum(${l.debitBaseMinor})`.mapWith(BigInt),
    credit: sql`sum(${l.creditBaseMinor})`.mapWith(BigInt),
  }).from(l).innerJoin(j, and(eq(j.organizationId, org), eq(j.id, l.journalEntryId)))
    .innerJoin(accounts, and(eq(accounts.organizationId, org), eq(accounts.id, l.accountId)))
    .leftJoin(doc, and(eq(doc.organizationId, org), eq(doc.journalEntryId, j.id)))
    .where(and(
      eq(l.organizationId, org), eq(l.partyType, role), inArray(accounts.code, controlCodesFor(role)),
      req.partyId ? eq(l.partyId, req.partyId) : undefined,
      inArray(j.status, ['posted', 'reversed']), reportPeriod(j.entryDate, req)
    )).groupBy(l.partyId, j.id, doc.id).orderBy(j.entryDate, j.createdAt, j.voucherNo, j.id);
}

export async function partyStatementReport(tx: TezAccountTx, req: ReportRunRequest, variant: string) {
  if (variant === 'customer_outstanding') {
    return outstanding(tx, req);
  }

  const customer = variant.startsWith('customer_');
  const role = customer ? 'customer' : 'supplier';
  const p = customer ? customers : suppliers;
  const org = req.organizationId;
  const parties = await tx.select({
    id: p.id, account: p.accountNumber, party: p.businessName, contact: p.contactName, phone: p.phone,
    currency: p.currencyCode, days: p.termDays, status: p.status,
  }).from(p).where(and(eq(p.organizationId, org), req.partyId ? eq(p.id, req.partyId) : undefined,
    req.status ? eq(p.status, req.status) : undefined)).orderBy(p.accountNumber);

  if (variant.endsWith('_directory')) {
    return reportTable(req, [
      ...partyColumns, { key: 'contact', label: 'Contact' }, { key: 'phone', label: 'Phone' },
      { key: 'currency', label: 'Currency' }, { key: 'days', label: 'Term Days', type: 'number' }, { key: 'status', label: 'Status' },
    ], parties.map(({ account, party, contact, phone, currency, days, status }) => ({
      account, party, contact, phone, currency, days, status,
    })), { parties: parties.length });
  }

  const opening = req.fromDate ? await queryPartyBalancesAsOfTx(tx, org, role,
    new Date(Date.parse(req.fromDate) - 86400000).toISOString().slice(0, 10), req.partyId ? [req.partyId] : undefined)
    : new Map<string, bigint>();
  const records = await vouchers(tx, req, customer);
  const byParty = new Map(groupRows(records, r => r.partyId ?? '').map(g => [g[0].partyId, g]));
  const detail = variant.endsWith('_detail');
  const items = await reportItemsTx(tx, org, customer, detail ? records.flatMap(r => r.docId ? [r.docId] : []) : []);
  const rows: ReportExecutionResult['rows'] = [];
  let debit = 0n;
  let credit = 0n;
  let closing = 0n;

  for (const { id, party, account } of parties) {
    let running = opening.get(id) ?? 0n;

    if (running) {
      rows.push({
        account, party, date: req.fromDate ?? null, brought: minorToNumber(running), balance: minorToNumber(running),
        number: null, type: null, reference: null, debit: null, credit: null,
        ...detail ? { code: null, description: null, qty: null, amount: null } : {},
      });
    }

    for (const entry of byParty.get(id) ?? []) {
      running += customer ? entry.debit - entry.credit : entry.credit - entry.debit;
      debit += entry.debit;
      credit += entry.credit;

      const sign = entry.docType === 'SC' || entry.docType === 'VC' ? -1n : 1n;
      const details = items.get(entry.docId ?? '') ?? [null];

      details.forEach((item, i) => {
        rows.push({
          account, party, brought: null, date: entry.date, number: entry.number, type: entry.type, reference: entry.reference,
          debit: i ? null : minorToNumber(entry.debit), credit: i ? null : minorToNumber(entry.credit),
          balance: i ? null : minorToNumber(running),
          ...detail ? {
            code: item?.code ?? null, description: item?.product ?? null,
            qty: item?.qty == null ? null : minorToNumber(item.qty * sign, 4),
            amount: item ? minorToNumber(item.amount * sign) : null,
          } : {},
        });
      });
    }

    closing += running;
  }

  return reportTable(req, [
    ...partyColumns, date, { key: 'type', label: 'Type' }, { key: 'number', label: 'Voucher #' },
    { key: 'reference', label: 'Reference' }, { key: 'brought', label: 'Brought Forward', type: 'number' },
    { key: 'debit', label: 'Debit', type: 'number' }, { key: 'credit', label: 'Credit', type: 'number' }, balance,
    ...detail ? [{ key: 'code', label: 'Code' }, { key: 'description', label: 'Description' },
      { key: 'qty', label: 'Qty', type: 'number' as const }, { key: 'amount', label: 'Line Amount', type: 'number' as const }] : [],
  ], rows, { debit: minorToNumber(debit), credit: minorToNumber(credit), grandTotal: minorToNumber(closing) });
}
