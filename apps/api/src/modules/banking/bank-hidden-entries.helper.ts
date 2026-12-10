import { and, eq, inArray } from 'drizzle-orm';
import { accounts, journalEntries, journalLines, type TezAccountTx } from '@tezaccount/db';
import { isCostOnlyJournalEntry, resolveEffectiveVoucherType } from '../ledger/cost-mask.helper.js';

export const BANK_VOUCHER_LABELS: Record<string, string> = {
  SR: 'Customer Receipt',
  RSR: 'Customer Refund',
  VP: 'Supplier Payment',
  VPW: 'Supplier Payment',
  EP: 'Expense',
  ER: 'Other Receipt',
  TRI: 'Bank Transfer',
  TRO: 'Bank Transfer',
  CN: 'Party Offset',
  JN: 'Journal Entry',
  LC: 'Letter of Credit',
  CLM: 'Warranty Refund',
};

export async function loadHiddenEntryIdsTx(
  tx: TezAccountTx,
  organizationId: string,
  rows: Array<{ entryId: string; voucherType: string; reversalOfEntryId: string | null }>
): Promise<Set<string>> {
  const entryIds = [...new Set(rows.map((r) => r.entryId))];

  if (entryIds.length === 0) {
    return new Set();
  }

  const parentIds = [...new Set(rows.map((r) => r.reversalOfEntryId).filter((id): id is string => Boolean(id)))];
  const [allAccts, entryLines, parentRows] = await Promise.all([
    tx.select({ id: accounts.id, code: accounts.code }).from(accounts).where(eq(accounts.organizationId, organizationId)),
    tx.select({ entryId: journalLines.journalEntryId, accountId: journalLines.accountId }).from(journalLines)
      .where(and(eq(journalLines.organizationId, organizationId), inArray(journalLines.journalEntryId, entryIds))),
    parentIds.length > 0
      ? tx.select({ id: journalEntries.id, voucherType: journalEntries.voucherType, reversalOfEntryId: journalEntries.reversalOfEntryId })
          .from(journalEntries).where(and(eq(journalEntries.organizationId, organizationId), inArray(journalEntries.id, parentIds)))
      : Promise.resolve([]),
  ]);
  const codeById = new Map(allAccts.map((a) => [a.id, a.code]));
  const metaById = new Map<string, { voucherType: string; reversalOfEntryId: string | null }>();

  for (const p of parentRows) {
    metaById.set(p.id, { voucherType: p.voucherType, reversalOfEntryId: p.reversalOfEntryId });
  }

  for (const r of rows) {
    metaById.set(r.entryId, { voucherType: r.voucherType, reversalOfEntryId: r.reversalOfEntryId });
  }

  const codesByEntry = new Map<string, string[]>();

  for (const el of entryLines) {
    const arr = codesByEntry.get(el.entryId) ?? [];

    arr.push(codeById.get(el.accountId) ?? '');
    codesByEntry.set(el.entryId, arr);
  }

  const hidden = new Set<string>();

  for (const r of rows) {
    const effectiveType = resolveEffectiveVoucherType(r, metaById);

    if (isCostOnlyJournalEntry(effectiveType, codesByEntry.get(r.entryId) ?? [])) {
      hidden.add(r.entryId);
    }
  }

  return hidden;
}

/* Narrow id-only scan; paging itself stays in SQL. */
export async function loadHiddenLedgerEntryIdsTx(tx: TezAccountTx, organizationId: string, accountId: string): Promise<string[]> {
  const rows = await tx
    .select({ entryId: journalEntries.id, voucherType: journalEntries.voucherType, reversalOfEntryId: journalEntries.reversalOfEntryId })
    .from(journalLines)
    .innerJoin(journalEntries, eq(journalLines.journalEntryId, journalEntries.id))
    .where(and(eq(journalLines.organizationId, organizationId), eq(journalLines.accountId, accountId), inArray(journalEntries.status, ['posted', 'reversed'])));

  return [...(await loadHiddenEntryIdsTx(tx, organizationId, rows))];
}
