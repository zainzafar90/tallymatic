import { and, eq, inArray, sql } from 'drizzle-orm';
import { accounts, auditLogs, journalEntries as j, journalLines as l, type TezAccountTx } from '@tezaccount/db';
import { minorToNumber } from '@tezaccount/shared';
import { resolveOrgBaseCurrencyTx } from '../fx/fx-context.helper.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';
import { queryWithholdingTx } from '../tax/withholding.query.js';
import { groupRows, reportPeriod, reportTable, sumMinor } from './report-table.js';
import type { ReportRunRequest } from './report-types.js';

const date = { key: 'date', label: 'Date' };
const month = { key: 'month', label: 'Month' };
const count = { key: 'count', label: 'Vouchers', type: 'number' } as const;
const remitted = { key: 'remitted', label: 'Remitted', type: 'number' } as const;

async function remittances(tx: TezAccountTx, req: ReportRunRequest) {
  return tx.select({
    date: j.entryDate, voucher: j.voucherNo, cpr: sql<string>`${auditLogs.diffJson}->>'cprNumber'`,
    taxPeriod: sql<string>`${auditLogs.diffJson}->>'taxPeriod'`,
    amount: sql`${l.debitBaseMinor} - ${l.creditBaseMinor}`.mapWith(BigInt),
  }).from(j)
    .innerJoin(auditLogs, and(
      eq(auditLogs.organizationId, req.organizationId), eq(auditLogs.entityType, 'wht_remittance'), eq(auditLogs.eventType, 'post'),
      eq(auditLogs.entityId, sql`coalesce(${j.reversalOfEntryId}, ${j.id})`)
    ))
    .innerJoin(l, and(eq(l.journalEntryId, j.id), eq(l.organizationId, req.organizationId)))
    .innerJoin(accounts, and(eq(accounts.id, l.accountId), eq(accounts.organizationId, req.organizationId)))
    .where(and(
      eq(j.organizationId, req.organizationId), inArray(j.status, ['posted', 'reversed']),
      req.branchId ? eq(j.branchId, req.branchId) : undefined,
      eq(accounts.code, NOMINAL_CODES.WHT_DEDUCTIONS), reportPeriod(j.entryDate, req)
    )).orderBy(j.entryDate, j.voucherNo);
}

async function withholdingEvidence(tx: TezAccountTx, req: ReportRunRequest, customer: boolean) {
  const { baseDigits } = await resolveOrgBaseCurrencyTx(tx, req.organizationId);
  const items = await queryWithholdingTx(tx, customer ? 'customer' : 'supplier', req);
  const showRemittances = !customer && !req.partyId && !req.supplierIds;
  const payments = showRemittances ? await remittances(tx, req) : [];
  const rows = [
    ...items.map(row => ({
      date: row.date, voucher: row.voucher, account: row.account, party: row.party,
      wht: minorToNumber(row.whtMinor, baseDigits),
      ...showRemittances ? { cpr: null, taxPeriod: null, remitted: null } : {},
    })),
    ...payments.map(p => ({
      date: p.date, voucher: p.voucher, account: null, party: null, wht: null,
      cpr: p.cpr, taxPeriod: p.taxPeriod, remitted: minorToNumber(p.amount, baseDigits),
    })),
  ].sort((a, b) => a.date.localeCompare(b.date) || a.voucher.localeCompare(b.voucher));
  const totals = { count: rows.length, wht: sumMinor(items, row => row.whtMinor, baseDigits) };

  return reportTable(req, [
    date, { key: 'voucher', label: 'Voucher #' }, { key: 'account', label: 'Account #' },
    customer ? { key: 'party', label: 'Customer' } : { key: 'party', label: 'Supplier' },
    { key: 'wht', label: 'WHT Withheld', type: 'number' },
    ...showRemittances ? [
      { key: 'cpr', label: 'CPR #' }, { key: 'taxPeriod', label: 'Tax Period' },
      { key: 'remitted', label: 'Remitted Without Supplier Link', type: 'number' },
    ] as const : [],
  ], rows, showRemittances ? { ...totals, remitted: sumMinor(payments, p => p.amount, baseDigits) } : totals);
}

async function fbrReport(tx: TezAccountTx, req: ReportRunRequest, variant: string) {
  const { baseDigits } = await resolveOrgBaseCurrencyTx(tx, req.organizationId);
  const payments = await remittances(tx, req);
  const amount = (items: typeof payments) => sumMinor(items, p => p.amount, baseDigits);
  const totals = { count: payments.length, remitted: amount(payments) };

  if (variant === 'wht_remittances') {
    return reportTable(req, [
      date, { key: 'voucher', label: 'Voucher #' }, { key: 'cpr', label: 'CPR #' }, { key: 'taxPeriod', label: 'Tax Period' }, remitted,
    ], payments.map(({ amount, ...p }) => ({ ...p, remitted: minorToNumber(amount, baseDigits) })), totals);
  }

  if (variant === 'wht_remittances_daily') {
    return reportTable(req, [date, count, remitted], groupRows(payments, p => p.date).map(group => ({
      date: group[0].date, count: group.length, remitted: amount(group),
    })), totals);
  }

  const deductions = await queryWithholdingTx(tx, 'supplier', req);
  const entries = [
    ...deductions.map(d => ({ month: d.date.slice(0, 7), withheld: d.whtMinor, paid: 0n })),
    ...payments.map(p => ({ month: p.date.slice(0, 7), withheld: 0n, paid: p.amount })),
  ].sort((a, b) => a.month.localeCompare(b.month));
  const amounts = (group: typeof entries) => ({
    wht: sumMinor(group, e => e.withheld, baseDigits), remitted: sumMinor(group, e => e.paid, baseDigits), netMovement: sumMinor(group, e => e.withheld - e.paid, baseDigits),
  });

  return reportTable(req, [
    month, { key: 'wht', label: 'Deductions', type: 'number' }, remitted, { key: 'netMovement', label: 'Net Movement', type: 'number' },
  ], groupRows(entries, e => e.month).map(group => ({ month: group[0].month, ...amounts(group) })), amounts(entries));
}

export async function whtSummaryReport(tx: TezAccountTx, req: ReportRunRequest, variant: string) {
  if (variant === 'wht_advance_unrated' || variant === 'wht_deductions_supplier_control') {
    return withholdingEvidence(tx, req, variant === 'wht_advance_unrated');
  }

  if (variant.startsWith('wht_remittances') || variant === 'wht_monthly') {
    return fbrReport(tx, req, variant);
  }

  const { baseDigits } = await resolveOrgBaseCurrencyTx(tx, req.organizationId);
  const customer = variant.startsWith('wht_advance_');
  const items = await queryWithholdingTx(tx, customer ? 'customer' : 'supplier', req);
  const totals = { count: items.length, wht: sumMinor(items, i => i.whtMinor, baseDigits) };
  const amounts = [
    count, { key: 'cash', label: 'Cash Paid/Recvd', type: 'number' }, { key: 'wht', label: 'WHT Withheld', type: 'number' },
  ] as const;
  const sums = (group: typeof items) => ({
    count: group.length, cash: sumMinor(group, e => e.cashMinor, baseDigits), wht: sumMinor(group, e => e.whtMinor, baseDigits),
  });

  if (variant.endsWith('_customer') || variant.endsWith('_supplier')) {
    const groups = groupRows(items, i => i.partyId).sort(([a], [b]) => a.account.localeCompare(b.account));

    return reportTable(req, [
      { key: 'account', label: 'Account #' }, { key: 'party', label: customer ? 'Customer' : 'Supplier' }, { key: 'ntn', label: 'NTN' }, ...amounts,
    ], groups.map(group => ({
      account: group[0].account, party: group[0].party, ntn: group[0].ntn, ...sums(group),
    })), totals);
  }

  if (variant === 'wht_deductions_rate') {
    const groups = groupRows(items, i => i.rateCode ?? '').sort(([a], [b]) => (a.rateCode ?? '').localeCompare(b.rateCode ?? ''));

    return reportTable(req, [{ key: 'rateCode', label: 'Rate Code' }, ...amounts],
      groups.map(group => ({ rateCode: group[0].rateCode, ...sums(group) })), totals);
  }

  const field = variant.endsWith('_daily') ? date : month;
  const key = (e: typeof items[number]) => field === date ? e.date : e.date.slice(0, 7);

  items.sort((a, b) => a.date.localeCompare(b.date));

  return reportTable(req, [field, ...amounts], groupRows(items, key).map(group => ({
    [field.key]: key(group[0]), ...sums(group),
  })), totals);
}
