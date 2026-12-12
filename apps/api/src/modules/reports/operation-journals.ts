import { matchesSelection } from './report-selection.js';
import { and, eq, inArray } from 'drizzle-orm';
import { accounts, journalEntries as entry, journalLines as line, type TezAccountTx } from '@tezaccount/db';
import { minorToNumber } from '@tezaccount/shared';
import { reportTable, sumMinor } from './report-table.js';
import type { ReportRunRequest } from './report-types.js';

export async function operationJournals(
  tx: TezAccountTx, req: ReportRunRequest, sources: Map<string, string>, digits: number
) {
  const org = req.organizationId;
  const ids = [...sources.keys()];
  const postings = [];

  for (let i = 0; i < ids.length; i += 10000) {
    const lines = await tx.select({
      id: entry.id, date: entry.entryDate, voucher: entry.voucherNo, description: line.description,
      code: accounts.code, account: accounts.name, debit: line.debitBaseMinor, credit: line.creditBaseMinor,
    }).from(line)
      .innerJoin(entry, and(eq(entry.organizationId, org), eq(entry.id, line.journalEntryId)))
      .innerJoin(accounts, and(eq(accounts.organizationId, org), eq(accounts.id, line.accountId)))
      .where(and(
        eq(line.organizationId, org), inArray(entry.id, ids.slice(i, i + 10000)), eq(entry.status, 'posted'),
        req.branchId ? eq(line.branchId, req.branchId) : undefined,
        matchesSelection(accounts.id, req.nominalId, req.nominalIds),
        matchesSelection(accounts.sectionId, req.sectionId, req.sectionIds)
      )).orderBy(entry.entryDate, entry.voucherNo, entry.id, line.lineNo);

    postings.push(...lines);
  }

  return reportTable(req, [
    { key: 'date', label: 'Date' }, { key: 'voucher', label: 'Voucher #' }, { key: 'source', label: 'Source' },
    { key: 'code', label: 'Code' }, { key: 'account', label: 'Account' }, { key: 'description', label: 'Description' },
    { key: 'debit', label: 'Debit', type: 'number' }, { key: 'credit', label: 'Credit', type: 'number' },
  ], postings.map(p => ({
    date: p.date, voucher: p.voucher, source: sources.get(p.id) ?? null, code: p.code, account: p.account,
    description: p.description, debit: minorToNumber(p.debit, digits), credit: minorToNumber(p.credit, digits),
  })), { debit: sumMinor(postings, p => p.debit, digits), credit: sumMinor(postings, p => p.credit, digits) });
}
