import { matchesSelection } from './report-selection.js';
import { and, desc, eq, inArray, lte, or, sql } from 'drizzle-orm';
import {
  accounts, bankReconciliations as rec, journalEntries as entry, journalLines as line,
  postDatedCheques as pdc, salesReceipts, supplierPayments, type TezAccountTx,
} from '@tezaccount/db';
import { CURRENCY_BY_CODE, minorToNumber } from '@tezaccount/shared';
import { loadHiddenEntryIdsTx } from '../banking/bank-hidden-entries.helper.js';
import { resolveOrgBaseCurrencyTx } from '../fx/fx-context.helper.js';
import { runPdcReport } from './pdc-report.js';
import { groupedBankActivity } from './grouped-bank-activity.js';
import { groupRows, reportPeriod, reportTable, sumMinor } from './report-table.js';
import type { ReportExecutionResult, ReportRunRequest } from './report-types.js';

const VOUCHERS: Record<string, string[]> = {
  bank_sales_receipts: ['SR', 'RSR'], bank_supplier_payments: ['VP', 'VPW', 'RVP'],
  bank_receipts: ['ER'], bank_payments: ['EP'], bank_transfers: ['TRI', 'TRO'],
};

async function bankLines(tx: TezAccountTx, req: ReportRunRequest, variant: string, hideCost: boolean) {
  const types = VOUCHERS[variant];
  const org = req.organizationId;
  const asOf = variant === 'bank_balances' || (variant === 'bank_grouped' && req.includeOpening);
  const settlement = variant === 'bank_supplier_payments' ? supplierPayments : salesReceipts;
  const party = variant === 'bank_supplier_payments' ? supplierPayments.supplierId : salesReceipts.customerId;
  const partyEntries = req.partyId ? tx.select({ id: settlement.journalEntryId }).from(settlement)
    .where(and(eq(settlement.organizationId, org), eq(party, req.partyId))) : undefined;
  const lines = await tx.select({
    id: line.id, entryId: entry.id, accountId: accounts.id, code: accounts.code, account: accounts.name,
    date: entry.entryDate, voucherType: entry.voucherType, number: entry.voucherNo, reversalOfEntryId: entry.reversalOfEntryId,
    debit: line.debitBaseMinor, credit: line.creditBaseMinor, currency: accounts.currencyCode,
    debitTxn: line.debitTxnMinor, creditTxn: line.creditTxnMinor, reference: entry.reference,
  }).from(line)
    .innerJoin(entry, and(eq(entry.organizationId, org), eq(entry.id, line.journalEntryId)))
    .innerJoin(accounts, and(eq(accounts.organizationId, org), eq(accounts.id, line.accountId)))
    .where(and(
      eq(line.organizationId, org), eq(accounts.isBankOrCash, true), inArray(entry.status, ['posted', 'reversed']),
      partyEntries ? or(inArray(entry.id, partyEntries), inArray(entry.reversalOfEntryId, partyEntries)) : undefined,
      matchesSelection(line.accountId, req.bankAccountId, req.bankAccountIds),
      reportPeriod(entry.entryDate, asOf ? { ...req, fromDate: undefined } : req),
      types ? or(inArray(entry.voucherType, types), inArray(entry.reversalOfEntryId,
        tx.select({ id: entry.id }).from(entry).where(and(eq(entry.organizationId, org), inArray(entry.voucherType, types))))) : undefined
    )).orderBy(entry.entryDate, entry.createdAt, entry.id, line.lineNo);

  if (!hideCost) {
    return lines;
  }

  const hidden = new Set<string>();

  for (let i = 0; i < lines.length; i += 10000) {
    const ids = await loadHiddenEntryIdsTx(tx, org, lines.slice(i, i + 10000));

    ids.forEach(id => hidden.add(id));
  }

  return lines.filter(l => !hidden.has(l.entryId));
}

async function balances(tx: TezAccountTx, req: ReportRunRequest, hideCost: boolean, lines: Awaited<ReturnType<typeof bankLines>>) {
  const org = req.organizationId;
  const banks = await tx.select({ id: accounts.id, account: accounts.name, code: accounts.code }).from(accounts)
    .where(and(eq(accounts.organizationId, org), eq(accounts.isBankOrCash, true), matchesSelection(accounts.id, req.bankAccountId, req.bankAccountIds)))
    .orderBy(accounts.code);
  const cheques = await tx.select({ id: pdc.bankAccountId, count: sql`count(*)`.mapWith(Number) }).from(pdc).where(and(
    eq(pdc.organizationId, org), inArray(pdc.status, ['received', 'presented']), hideCost ? eq(pdc.direction, 'PDCR') : undefined,
    req.toDate ? lte(pdc.chequeDate, req.toDate) : undefined
  )).groupBy(pdc.bankAccountId);
  const records = await tx.select({ id: rec.bankAccountId, count: sql`count(*)`.mapWith(Number) }).from(rec)
    .where(and(eq(rec.organizationId, org), req.toDate ? lte(rec.statementDate, req.toDate) : undefined)).groupBy(rec.bankAccountId);
  const pending = new Map(cheques.map(r => [r.id, r.count]));
  const saved = new Map(records.map(r => [r.id, r.count]));
  const book = new Map<string, bigint>();
  const totals = { accounts: banks.length };

  for (const l of lines) {
    book.set(l.accountId, (book.get(l.accountId) ?? 0n) + l.debit - l.credit);
  }

  return reportTable(req, [
    { key: 'code', label: 'Code' }, { key: 'account', label: 'Bank / Cash Account' },
    { key: 'bookBalance', label: 'Book Balance', type: 'number' }, { key: 'pendingPdcs', label: 'Pending PDCs', type: 'number' },
    { key: 'reconciliations', label: 'Saved Reconciliations', type: 'number' },
  ], banks.map(b => ({
    code: b.code, account: b.account, bookBalance: minorToNumber(book.get(b.id) ?? 0n),
    pendingPdcs: pending.get(b.id) ?? 0, reconciliations: saved.get(b.id) ?? 0,
  })), totals);
}

export async function runBankReport(
  tx: TezAccountTx, req: ReportRunRequest, variant: string, hideCost: boolean
): Promise<ReportExecutionResult> {
  if (variant.startsWith('pdc_')) {
    return runPdcReport(tx, req, variant, hideCost);
  }

  const matchBank = matchesSelection(rec.bankAccountId, req.bankAccountId, req.bankAccountIds);
  const accountsCols = [{ key: 'code', label: 'Code' }, { key: 'account', label: 'Bank / Cash Account' }];

  if (variant === 'bank_reconciliation') {
    const records = await tx.select({ record: rec, account: accounts.name, code: accounts.code }).from(rec)
      .innerJoin(accounts, and(eq(accounts.id, rec.bankAccountId), eq(accounts.organizationId, req.organizationId)))
      .where(and(eq(rec.organizationId, req.organizationId), matchBank, reportPeriod(rec.statementDate, req)))
      .orderBy(desc(rec.statementDate), desc(rec.createdAt), rec.id);
    const rows = records.map(({ record: r, account, code }) => {
      const digits = CURRENCY_BY_CODE.get(r.currencyCode)?.minorDigits ?? 2;

      return {
        date: r.statementDate, code, account, currency: r.currencyCode, matched: r.reconciledLineIds.length,
        statement: minorToNumber(r.statementBalanceTxnMinor, digits), book: minorToNumber(r.bookBalanceTxnMinor, digits),
        difference: minorToNumber(r.differenceTxnMinor, digits),
      };
    });

    return reportTable(req, [
      { key: 'date', label: 'Date' }, ...accountsCols, { key: 'currency', label: 'Currency' },
      { key: 'matched', label: 'Matched Items', type: 'number' }, { key: 'statement', label: 'Statement Balance', type: 'number' },
      { key: 'book', label: 'Book Balance', type: 'number' }, { key: 'difference', label: 'Difference', type: 'number' },
    ], rows, { count: rows.length });
  }

  let lines = await bankLines(tx, req, variant, hideCost);

  if (variant === 'bank_grouped') {
    return groupedBankActivity(tx, req, hideCost, lines);
  }

  if (variant === 'bank_balances') {
    return balances(tx, req, hideCost, lines);
  }

  if (variant === 'bank_reconciled' || variant === 'bank_unreconciled') {
    const records = await tx.select({ ids: rec.reconciledLineIds }).from(rec)
      .where(and(eq(rec.organizationId, req.organizationId), matchBank, req.toDate ? lte(rec.statementDate, req.toDate) : undefined));
    const cleared = new Set(records.flatMap(r => r.ids));
    const { baseCurrency } = await resolveOrgBaseCurrencyTx(tx, req.organizationId);

    lines = lines.filter(l => (l.currency === baseCurrency || l.debitTxn || l.creditTxn) && cleared.has(l.id) === (variant === 'bank_reconciled'));
  }

  const totals = { count: lines.length, total: sumMinor(lines, l => l.debit - l.credit) };
  const amounts = [
    { key: 'moneyIn', label: 'Money In', type: 'number' }, { key: 'moneyOut', label: 'Money Out', type: 'number' },
  ] as const;
  const type = { key: 'voucherType', label: 'Type' };
  const byType = variant === 'bank_by_type';

  if (byType || variant === 'bank_activity_summary') {
    const rows = groupRows(lines, l => l.accountId + (byType ? l.voucherType : '')).map(group => ({
      code: group[0].code, account: group[0].account, ...byType ? { voucherType: group[0].voucherType } : {},
      moneyIn: sumMinor(group, l => l.debit), moneyOut: sumMinor(group, l => l.credit),
      net: sumMinor(group, l => l.debit - l.credit),
    }));

    return reportTable(req, [
      ...accountsCols, ...byType ? [type] : [], ...amounts, { key: 'net', label: 'Net Movement', type: 'number' },
    ], rows, totals);
  }

  return reportTable(req, [
    { key: 'date', label: 'Date' }, ...accountsCols, type, { key: 'number', label: 'Voucher #' },
    { key: 'reference', label: 'Reference' }, ...amounts,
  ], lines.map(l => ({
    date: l.date, code: l.code, account: l.account, voucherType: l.voucherType, number: l.number,
    reference: l.reference, moneyIn: minorToNumber(l.debit), moneyOut: minorToNumber(l.credit),
  })), totals);
}
