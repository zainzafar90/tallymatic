import { and, eq, inArray, lte, sql, type SQLWrapper } from 'drizzle-orm';
import { accounts, journalEntries, journalLines, type TezAccountTx } from '@tezaccount/db';
import { NOMINAL_CODES } from './nominal-codes.js';

export function controlCodesFor(partyType: 'customer' | 'supplier'): string[] {
  return partyType === 'customer'
    ? [NOMINAL_CODES.DEBTORS, NOMINAL_CODES.CUSTOMER_ADVANCE]
    : [NOMINAL_CODES.TRADE_CREDITORS];
}

export function partyBalancesQuery(
  tx: TezAccountTx,
  organizationId: string,
  partyType: 'customer' | 'supplier',
  asOfDate?: string,
  partyIds?: string[] | SQLWrapper
) {
  const debit = journalLines.debitBaseMinor;
  const credit = journalLines.creditBaseMinor;
  const net = partyType === 'customer' ? sql`${debit} - ${credit}` : sql`${credit} - ${debit}`;

  return tx.select({
    partyId: journalLines.partyId,
    balance: sql<string>`COALESCE(SUM(${net}), 0)`.as('balance_minor'),
  })
    .from(journalLines)
    .innerJoin(journalEntries, eq(journalLines.journalEntryId, journalEntries.id))
    .innerJoin(accounts, eq(journalLines.accountId, accounts.id))
    .where(and(
      eq(journalLines.organizationId, organizationId),
      eq(journalLines.partyType, partyType),
      inArray(accounts.code, controlCodesFor(partyType)),
      inArray(journalEntries.status, ['posted', 'reversed']),
      partyIds ? inArray(journalLines.partyId, partyIds) : undefined,
      asOfDate ? lte(journalEntries.entryDate, asOfDate) : undefined
    ))
    .groupBy(journalLines.partyId);
}

export async function queryPartyBalancesAsOfTx(
  tx: TezAccountTx,
  organizationId: string,
  partyType: 'customer' | 'supplier',
  asOfDate?: string,
  partyIds?: string[]
): Promise<Map<string, bigint>> {
  const rows = await partyBalancesQuery(tx, organizationId, partyType, asOfDate, partyIds);
  const map = new Map<string, bigint>();

  for (const row of rows) {
    if (row.partyId) {
      map.set(row.partyId, BigInt(row.balance));
    }
  }

  return map;
}
