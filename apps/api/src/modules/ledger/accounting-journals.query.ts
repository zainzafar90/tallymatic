import { asc, desc, eq } from 'drizzle-orm';
import {
  accounts,
  journalEntries,
  journalLines,
  withTenantTx,
  type TallymaticDb,
} from '@tallymatic/db';
import { minorToNumber } from '@tallymatic/shared';
import { todayIsoDate } from '../../infra/tenant-context.js';

export async function listJournalEntriesAndAccounts(db: TallymaticDb, organizationId: string) {
  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const [acctRows, entryRows, lineRows] = await Promise.all([
        tx
          .select()
          .from(accounts)
          .where(eq(accounts.organizationId, organizationId))
          .orderBy(asc(accounts.code)),
        tx
          .select()
          .from(journalEntries)
          .orderBy(desc(journalEntries.entryDate), desc(journalEntries.createdAt))
          .limit(50),
        tx.select().from(journalLines),
      ]);

      const debitByEntry = new Map<string, bigint>();

      for (const line of lineRows) {
        debitByEntry.set(line.journalEntryId, (debitByEntry.get(line.journalEntryId) ?? 0n) + line.debitBaseMinor);
      }

      return {
        today: todayIsoDate(),
        accounts: acctRows
          .filter((a) => a.status === 'active')
          .map((a) => ({ code: a.code, name: a.name, category: a.category })),
        journals: entryRows.map((entry) => ({
          id: entry.id,
          voucherType: entry.voucherType,
          voucherNo: entry.voucherNo,
          entryDate: entry.entryDate,
          reference: entry.reference ?? '',
          memo: entry.memo ?? '',
          status: entry.status,
          reversedByEntryId: entry.reversedByEntryId,
          reversalOfEntryId: entry.reversalOfEntryId,
          totalDebit: minorToNumber(debitByEntry.get(entry.id) ?? 0n),
        })),
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}
