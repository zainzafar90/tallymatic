import { buildTrialBalanceFromTotals, type SqlTbAccountMeta } from '../ledger/ledger-sql-aggregate.helper.js';
import { and, eq, inArray, isNotNull, or, sql } from 'drizzle-orm';
import { CASH_BASIS_VOUCHER_TYPES, forEachSettledCashLine } from '@tezaccount/accounting-core';
import { accounts, journalEntries as entry, journalLines as line, type TezAccountTx } from '@tezaccount/db';
import { buildCashSettlementLinksTx } from '../ledger/cash-basis-links.js';
import { matchesSelection } from './report-selection.js';
import { groupRows, reportPeriod } from './report-table.js';
import type { ReportRunRequest } from './report-types.js';

export async function ledgerActivityLines(tx: TezAccountTx, req: ReportRunRequest, canViewBanks: boolean) {
  const org = req.organizationId;
  const cash = req.basis === 'cash';
  const links = cash ? await buildCashSettlementLinksTx(tx, org, req) : [];
  const settlements = new Map(links.map(l => [l.journalEntryId, l]));
  const settled = links.length ? sql`${entry.id} = ANY(${sql.param([...settlements.keys()])}::uuid[])` : undefined;
  const period = reportPeriod(entry.entryDate, req);
  const cashOnly = or(isNotNull(line.cashSettledAt), inArray(entry.voucherType, [...CASH_BASIS_VOUCHER_TYPES]));
  const match = and(
    matchesSelection(accounts.id, req.nominalId, req.nominalIds),
    matchesSelection(accounts.sectionId, req.sectionId, req.sectionIds),
    canViewBanks ? undefined : eq(accounts.isBankOrCash, false),
    req.businessUnitId ? eq(line.businessUnitId, req.businessUnitId) : undefined,
    req.branchId ? eq(line.branchId, req.branchId) : undefined,
    req.projectId ? eq(line.projectId, req.projectId) : undefined,
  );
  const rows = await tx.select({
    accountId: line.accountId,
    selected: match ? sql<boolean>`${match}` : sql<boolean>`true`,
    businessUnitId: line.businessUnitId, projectId: line.projectId,
    journalEntryId: entry.id, entryDate: entry.entryDate, voucherNo: entry.voucherNo, voucherType: entry.voucherType,
    currency: entry.currencyCode, rate: entry.exchangeRate, reversal: entry.reversalOfEntryId,
    createdAt: entry.createdAt, postedAt: entry.postedAt,
    reference: entry.reference, memo: entry.memo, status: entry.status, description: line.description,
    debitBaseMinor: line.debitBaseMinor, creditBaseMinor: line.creditBaseMinor, code: accounts.code, account: accounts.name,
  }).from(line)
    .innerJoin(entry, and(eq(entry.organizationId, org), eq(entry.id, line.journalEntryId)))
    .innerJoin(accounts, and(eq(accounts.organizationId, org), eq(accounts.id, line.accountId)))
    .where(and(
      eq(line.organizationId, org), inArray(entry.status, ['posted', 'reversed']),
      cash ? or(settled, and(period, match, cashOnly)) : and(period, match)
    )).orderBy(entry.entryDate, entry.createdAt, entry.id, line.lineNo);

  if (!links.length) {
    return rows;
  }

  return groupRows(rows, row => row.journalEntryId).flatMap(group => {
    const settlement = settlements.get(group[0].journalEntryId);

    if (!settlement) {
      return group;
    }

    const lines = group.map(row => ({
      row, accountCode: row.code, debitBaseMinor: row.debitBaseMinor, creditBaseMinor: row.creditBaseMinor,
      businessUnitId: row.businessUnitId ?? undefined, projectId: row.projectId ?? undefined,
    }));
    const scaled: typeof rows = [];

    /* Filter after balancing the entire voucher. */
    forEachSettledCashLine(lines, settlement, ({ row }, debitBaseMinor, creditBaseMinor) => {
      if (row.selected && (debitBaseMinor || creditBaseMinor)) {
        scaled.push({ ...row, debitBaseMinor, creditBaseMinor });
      }
    });

    return scaled;
  });
}

export async function cashTrialBalance(tx: TezAccountTx, req: ReportRunRequest, acctRows: SqlTbAccountMeta[], canViewBanks: boolean) {
  const rows = await ledgerActivityLines(tx, req, canViewBanks);
  const totals = new Map<string, { dr: bigint; cr: bigint }>();

  for (const row of rows) {
    const current = totals.get(row.accountId) ?? { dr: 0n, cr: 0n };

    current.dr += row.debitBaseMinor;
    current.cr += row.creditBaseMinor;
    totals.set(row.accountId, current);
  }

  return { ...buildTrialBalanceFromTotals(acctRows, totals, !canViewBanks), basis: 'cash' as const };
}
