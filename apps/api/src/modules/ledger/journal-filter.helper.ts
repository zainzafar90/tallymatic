import { and, eq, gte, lte, or, sql, type SQL } from 'drizzle-orm';
import { journalEntries, journalLines, type TallymaticTx } from '@tallymatic/db';
import { escapeLikeToken } from '../../infra/pagination.helper.js';

export interface JournalListOptions {
  limit?: number;
  offset?: number;
  q?: string;
  dateFrom?: string;
  dateTo?: string;
}

export function journalFilterClauses(organizationId: string, opts?: JournalListOptions) {
  const clauses = [eq(journalEntries.organizationId, organizationId)];
  const q = opts?.q?.trim().toLowerCase();

  if (q) {
    const esc = `%${escapeLikeToken(q)}%`;
    const match = or(
      sql`LOWER(${journalEntries.voucherNo}) LIKE ${esc} ESCAPE '\\'`,
      sql`LOWER(COALESCE(${journalEntries.reference}, '')) LIKE ${esc} ESCAPE '\\'`,
      sql`LOWER(COALESCE(${journalEntries.memo}, '')) LIKE ${esc} ESCAPE '\\'`
    );

    if (match) {
      clauses.push(match);
    }
  }

  if (opts?.dateFrom) {
    clauses.push(gte(journalEntries.entryDate, opts.dateFrom));
  }

  if (opts?.dateTo) {
    clauses.push(lte(journalEntries.entryDate, opts.dateTo));
  }

  return and(...clauses);
}

export async function sumFilteredDebit(tx: TallymaticTx, where: SQL | undefined): Promise<bigint> {
  const [row] = await tx
    .select({ total: sql<string>`COALESCE(SUM(${journalLines.debitBaseMinor}), 0)::text` })
    .from(journalLines)
    .innerJoin(journalEntries, eq(journalLines.journalEntryId, journalEntries.id))
    .where(where);

  return BigInt(row?.total ?? '0');
}
