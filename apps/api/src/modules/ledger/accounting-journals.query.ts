import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import {
  accounts,
  businessUnits,
  journalEntries,
  journalLines,
  withTenantTx,
  type TallymaticDb,
} from '@tallymatic/db';
import { minorToNumber } from '@tallymatic/shared';
import { NotFoundError } from '../../infra/errors.js';
import { todayIsoDate, type ActorRole } from '../../infra/tenant-context.js';
import { isCostHiddenForActorTx } from '../pdf/pdf-access.helper.js';
import { NOMINAL_CODES } from './nominal-codes.js';

export async function listJournalEntriesAndAccounts(
  db: TallymaticDb,
  organizationId: string,
  actor?: { actorId?: string; actorRole: ActorRole; hideCostAndMargin?: boolean }
) {
  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const [acctRows, entryRows, hideCostPolicy] = await Promise.all([
        tx
          .select()
          .from(accounts)
          .where(eq(accounts.organizationId, organizationId))
          .orderBy(asc(accounts.code)),
        tx
          .select()
          .from(journalEntries)
          .where(eq(journalEntries.organizationId, organizationId))
          .orderBy(desc(journalEntries.entryDate), desc(journalEntries.createdAt))
          .limit(50),
        actor ? isCostHiddenForActorTx(tx, organizationId, actor.actorId, actor.actorRole) : Promise.resolve(false),
      ]);
      const hideCost = Boolean(actor?.hideCostAndMargin || hideCostPolicy);
      const entryIds = entryRows.map((e) => e.id);
      const lineRows = entryIds.length > 0
        ? await tx
            .select()
            .from(journalLines)
            .where(and(eq(journalLines.organizationId, organizationId), inArray(journalLines.journalEntryId, entryIds)))
        : [];
      const hiddenAcctIds = hideCost
        ? new Set(acctRows.filter((a) => a.code === NOMINAL_CODES.COGS || a.code === NOMINAL_CODES.STOCK).map((a) => a.id))
        : new Set<string>();
      const debitByEntry = new Map<string, bigint>();

      for (const line of lineRows) {
        if (hiddenAcctIds.has(line.accountId)) {
          continue;
        }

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

export async function getJournalEntryDetail(
  db: TallymaticDb,
  organizationId: string,
  journalId: string,
  actor?: { actorId?: string; actorRole: ActorRole; hideCostAndMargin?: boolean }
) {
  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const [entry, hideCostPolicy] = await Promise.all([
        tx
          .select()
          .from(journalEntries)
          .where(and(eq(journalEntries.id, journalId), eq(journalEntries.organizationId, organizationId)))
          .limit(1)
          .then((r) => r[0]),
        actor ? isCostHiddenForActorTx(tx, organizationId, actor.actorId, actor.actorRole) : Promise.resolve(false),
      ]);
      const hideCost = Boolean(actor?.hideCostAndMargin || hideCostPolicy);

      if (!entry) {
        throw new NotFoundError('Journal entry not found');
      }

      const [lines, acctRows, unitRows] = await Promise.all([
        tx
          .select()
          .from(journalLines)
          .where(and(eq(journalLines.journalEntryId, entry.id), eq(journalLines.organizationId, organizationId)))
          .orderBy(asc(journalLines.lineNo)),
        tx.select({ id: accounts.id, code: accounts.code, name: accounts.name }).from(accounts).where(eq(accounts.organizationId, organizationId)),
        tx.select({ id: businessUnits.id, name: businessUnits.name }).from(businessUnits).where(eq(businessUnits.organizationId, organizationId)),
      ]);
      const acctById = new Map(acctRows.map((a) => [a.id, a]));
      const unitById = new Map(unitRows.map((u) => [u.id, u.name]));

      return {
        hideCostAndMargin: hideCost,
        entry: {
          id: entry.id,
          voucherType: entry.voucherType,
          voucherNo: entry.voucherNo,
          entryDate: entry.entryDate,
          reference: entry.reference ?? '',
          memo: entry.memo ?? '',
          status: entry.status,
          reversalOfEntryId: entry.reversalOfEntryId,
          reversedByEntryId: entry.reversedByEntryId,
        },
        lines: lines
          .map((l) => {
            const acct = acctById.get(l.accountId);

            return {
              id: l.id,
              lineNo: l.lineNo,
              accountCode: acct?.code ?? '',
              accountName: acct?.name ?? 'Account',
              divisionName: l.businessUnitId ? (unitById.get(l.businessUnitId) ?? 'General') : 'General',
              description: l.description ?? '',
              debit: minorToNumber(l.debitBaseMinor),
              credit: minorToNumber(l.creditBaseMinor),
            };
          })
          .filter((l) => !hideCost || (l.accountCode !== NOMINAL_CODES.COGS && l.accountCode !== NOMINAL_CODES.STOCK)),
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}
