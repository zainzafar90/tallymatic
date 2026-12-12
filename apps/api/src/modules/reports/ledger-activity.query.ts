import { buildTrialBalanceFromTotals, type SqlTbAccountMeta } from '../ledger/ledger-sql-aggregate.helper.js';
import { and, eq, inArray, isNotNull, or, sql } from 'drizzle-orm';
import { CASH_BASIS_VOUCHER_TYPES, forEachSettledCashLine } from '@tezaccount/accounting-core';
import { accounts, journalEntries as entry, journalLines as line, type TezAccountTx } from '@tezaccount/db';
import { buildCashSettlementLinksTx } from '../ledger/cash-basis-links.js';
import { matchesSelection } from './report-selection.js';
import { groupRows, reportPeriod } from './report-table.js';
import type { ReportRunRequest } from './report-types.js';

type Account = Pick<SqlTbAccountMeta, 'id' | 'name' | 'code' | 'isBankOrCash'>;

async function activityAccounts(tx: TezAccountTx, req: ReportRunRequest, canViewBanks: boolean, catalog?: Account[]) {
  const filter = and(
    matchesSelection(accounts.id, req.nominalId, req.nominalIds),
    matchesSelection(accounts.sectionId, req.sectionId, req.sectionIds)
  );
  const rows = catalog && !filter ? catalog : await tx.select({
    id: accounts.id, name: accounts.name, code: accounts.code, isBankOrCash: accounts.isBankOrCash,
    selected: filter ? sql<boolean>`${filter}` : sql<boolean>`true`,
  }).from(accounts).where(eq(accounts.organizationId, req.organizationId));
  const byId = new Map(rows.map(a => [a.id, a]));
  const visible = rows.filter(a => (canViewBanks || !a.isBankOrCash) && (!('selected' in a) || a.selected));
  const scope = visible.length === rows.length ? undefined : sql`${line.accountId} = ANY(${sql.param(visible.map(a => a.id))}::uuid[])`;

  return { byId, scope };
}

export async function ledgerActivityLines(tx: TezAccountTx, req: ReportRunRequest, canViewBanks: boolean, catalog?: Account[]) {
  const org = req.organizationId;
  const cash = req.basis === 'cash';
  const links = cash ? await buildCashSettlementLinksTx(tx, org, req) : [];
  const settlements = new Map(links.map(l => [l.journalEntryId, l]));
  const settled = links.length ? sql`${entry.id} = ANY(${sql.param([...settlements.keys()])}::uuid[])` : undefined;
  const period = reportPeriod(entry.entryDate, req);
  const cashOnly = or(isNotNull(line.cashSettledAt), inArray(entry.voucherType, [...CASH_BASIS_VOUCHER_TYPES]));
  const { byId, scope } = await activityAccounts(tx, req, canViewBanks, catalog);
  const match = and(
    scope,
    req.businessUnitId ? eq(line.businessUnitId, req.businessUnitId) : undefined,
    req.branchId ? eq(line.branchId, req.branchId) : undefined,
    req.projectId ? eq(line.projectId, req.projectId) : undefined,
  );
  const activity = await tx.select({
    accountId: line.accountId,
    selected: match ? sql<boolean>`${match}` : sql<boolean>`true`,
    businessUnitId: line.businessUnitId, projectId: line.projectId,
    journalEntryId: entry.id, entryDate: entry.entryDate, voucherNo: entry.voucherNo, voucherType: entry.voucherType,
    currency: entry.currencyCode, rate: entry.exchangeRate, reversal: entry.reversalOfEntryId,
    createdAt: entry.createdAt, postedAt: entry.postedAt,
    reference: entry.reference, memo: entry.memo, status: entry.status, description: line.description,
    debitBaseMinor: line.debitBaseMinor, creditBaseMinor: line.creditBaseMinor,
  }).from(line)
    .innerJoin(entry, and(eq(entry.organizationId, org), eq(entry.id, line.journalEntryId)))
    .where(and(
      eq(line.organizationId, org), inArray(entry.status, ['posted', 'reversed']),
      cash ? or(settled, and(period, match, cashOnly)) : and(period, match)
    )).orderBy(entry.entryDate, entry.createdAt, entry.id, line.lineNo);

  const rows = activity.flatMap(row => {
    const account = byId.get(row.accountId);

    return account ? [{ ...row, code: account.code, account: account.name }] : [];
  });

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
  const rows = await ledgerActivityLines(tx, req, canViewBanks, acctRows);
  const totals = new Map<string, { dr: bigint; cr: bigint }>();

  for (const row of rows) {
    const current = totals.get(row.accountId) ?? { dr: 0n, cr: 0n };

    current.dr += row.debitBaseMinor;
    current.cr += row.creditBaseMinor;
    totals.set(row.accountId, current);
  }

  return { ...buildTrialBalanceFromTotals(acctRows, totals, !canViewBanks), basis: 'cash' as const };
}
