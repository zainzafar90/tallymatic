import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import {
  accounts,
  journalEntries,
  journalLines,
  withTenantTx,
  type TezAccountDb,
} from '@tezaccount/db';
import { minorToNumber } from '@tezaccount/shared';
import { todayIsoDate } from '../../infra/tenant-context.js';
import { canActorViewBankDetails, isCostHiddenForActorTx, type CostActorContext } from '../pdf/pdf-access.helper.js';
import { journalFilterClauses, sumFilteredDebit, type JournalListOptions } from './journal-filter.helper.js';
import {
  COST_SENSITIVE_NOMINAL_CODES,
  isCostOnlyJournalEntry,
  resolveEffectiveVoucherType,
} from './cost-mask.helper.js';

export type LedgerActorContext = CostActorContext;

export async function listJournalEntriesAndAccounts(
  db: TezAccountDb,
  organizationId: string,
  actor?: LedgerActorContext,
  opts?: JournalListOptions
) {
  const limit = Math.min(Math.max(opts?.limit ?? 50, 1), 500);
  const offset = Math.max(opts?.offset ?? 0, 0);
  const where = journalFilterClauses(organizationId, opts);

  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const [acctRows, entryRows, hideCostPolicy, [countRow]] = await Promise.all([
        tx
          .select()
          .from(accounts)
          .where(eq(accounts.organizationId, organizationId))
          .orderBy(asc(accounts.code)),
        tx
          .select()
          .from(journalEntries)
          .where(where)
          .orderBy(desc(journalEntries.entryDate), desc(journalEntries.createdAt), desc(journalEntries.id))
          .limit(limit)
          .offset(offset),
        actor
          ? isCostHiddenForActorTx(tx, organizationId, actor.actorId, actor.actorRole, actor.permissions)
          : Promise.resolve(false),
        tx.select({ cnt: sql<number>`COUNT(*)::int` }).from(journalEntries).where(where),
      ]);
      const hideCost = Boolean(actor?.hideCostAndMargin || hideCostPolicy);
      const canViewBanks = canActorViewBankDetails(actor);
      const bankAcctIds = new Set(acctRows.filter((a) => a.isBankOrCash).map((a) => a.id));
      const entryIds = entryRows.map((e) => e.id);
      const parentIds = [...new Set(entryRows.map((e) => e.reversalOfEntryId).filter((id): id is string => Boolean(id)))];
      const [lineRows, parentRows] = await Promise.all([
        entryIds.length > 0
          ? tx.select().from(journalLines)
              .where(and(eq(journalLines.organizationId, organizationId), inArray(journalLines.journalEntryId, entryIds)))
          : Promise.resolve([]),
        hideCost && parentIds.length > 0
          ? tx.select({ id: journalEntries.id, voucherType: journalEntries.voucherType, reversalOfEntryId: journalEntries.reversalOfEntryId })
              .from(journalEntries).where(and(eq(journalEntries.organizationId, organizationId), inArray(journalEntries.id, parentIds)))
          : Promise.resolve([]),
      ]);
      const entryMetaById = new Map<string, { voucherType: string; reversalOfEntryId: string | null }>();

      for (const p of [...parentRows, ...entryRows]) {
        entryMetaById.set(p.id, { voucherType: p.voucherType, reversalOfEntryId: p.reversalOfEntryId });
      }

      const codeByAcctId = new Map(acctRows.map((a) => [a.id, a.code]));
      const linesByEntry = new Map<string, typeof lineRows>();

      for (const line of lineRows) {
        const list = linesByEntry.get(line.journalEntryId) ?? [];

        list.push(line);
        linesByEntry.set(line.journalEntryId, list);
      }

      const debitByEntry = new Map<string, bigint>();

      for (const entry of entryRows) {
        const lines = linesByEntry.get(entry.id) ?? [];
        const effectiveType = resolveEffectiveVoucherType(entry, entryMetaById);

        if (hideCost && isCostOnlyJournalEntry(effectiveType, lines.map((l) => codeByAcctId.get(l.accountId) ?? ''))) {
          debitByEntry.set(entry.id, 0n);
          continue;
        }

        let sum = 0n;

        for (const line of lines) {
          const code = codeByAcctId.get(line.accountId) ?? '';

          if ((hideCost && COST_SENSITIVE_NOMINAL_CODES.has(code)) || (!canViewBanks && bankAcctIds.has(line.accountId))) {
            continue;
          }

          sum += line.debitBaseMinor;
        }

        debitByEntry.set(entry.id, sum);
      }

      const filteredTotalDebit = hideCost || !canViewBanks ? null : await sumFilteredDebit(tx, where);

      return {
        today: todayIsoDate(),
        totalEntries: countRow?.cnt ?? entryRows.length,
        filteredTotalDebit: filteredTotalDebit === null ? null : minorToNumber(filteredTotalDebit),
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
