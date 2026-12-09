import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import {
  accounts, journalEntries, journalLines, withTenantTx, type TallymaticDb, type TallymaticTx,
} from '@tallymatic/db';
import { minorToNumber } from '@tallymatic/shared';
import { NotFoundError } from '../../infra/errors.js';
import { isCostOnlyJournalEntry, resolveEffectiveVoucherType } from '../ledger/cost-mask.helper.js';
import { isCostHiddenForActorTx, type CostActorContext } from '../pdf/pdf-access.helper.js';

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
  CLM: 'Warranty Refund',
};

async function loadHiddenEntryIdsTx(
  tx: TallymaticTx,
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

export async function getRecentBankActivity(
  db: TallymaticDb,
  organizationId: string,
  actor?: CostActorContext
) {
  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const [bankRows, hideCost] = await Promise.all([
        tx.select({ id: accounts.id, code: accounts.code, name: accounts.name })
          .from(accounts).where(and(eq(accounts.organizationId, organizationId), eq(accounts.isBankOrCash, true))),
        actor
          ? isCostHiddenForActorTx(tx, organizationId, actor.actorId, actor.actorRole, actor.permissions, actor.hideCostAndMargin)
          : Promise.resolve(false),
      ]);
      const bankIds = bankRows.map((b) => b.id);
      const bankById = new Map(bankRows.map((b) => [b.id, b]));

      if (bankIds.length === 0) {
        return { rows: [] };
      }

      const rawLines = await tx
        .select({
          lineId: journalLines.id, entryId: journalEntries.id, accountId: journalLines.accountId,
          reversalOfEntryId: journalEntries.reversalOfEntryId,
          description: journalLines.description, debitBaseMinor: journalLines.debitBaseMinor,
          creditBaseMinor: journalLines.creditBaseMinor, entryDate: journalEntries.entryDate,
          voucherType: journalEntries.voucherType, voucherNo: journalEntries.voucherNo,
          reference: journalEntries.reference, memo: journalEntries.memo,
        })
        .from(journalLines)
        .innerJoin(journalEntries, eq(journalLines.journalEntryId, journalEntries.id))
        .where(and(inArray(journalLines.accountId, bankIds), inArray(journalEntries.status, ['posted', 'reversed'])))
        .orderBy(desc(journalEntries.entryDate), desc(journalEntries.createdAt))
        .limit(hideCost ? 500 : 50);
      const hiddenIds = hideCost ? await loadHiddenEntryIdsTx(tx, organizationId, rawLines) : new Set<string>();
      const lines = rawLines.filter((l) => !hiddenIds.has(l.entryId)).slice(0, 50);

      return {
        rows: lines.map((l) => ({
          id: l.lineId, entryDate: l.entryDate, bankAccountId: l.accountId,
          bankAccountName: bankById.get(l.accountId)?.name ?? 'Bank / Cash',
          voucherType: l.voucherType, typeLabel: BANK_VOUCHER_LABELS[l.voucherType] ?? l.voucherType,
          voucherNo: l.voucherNo, reference: l.reference ?? '', description: l.description || l.memo || '',
          moneyIn: minorToNumber(l.debitBaseMinor), moneyOut: minorToNumber(l.creditBaseMinor),
        })),
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}

export async function getBankAccountLedger(
  db: TallymaticDb,
  params: { organizationId: string; bankAccountId: string; fromDate?: string; toDate?: string; maxVisible?: number; actor?: CostActorContext }
) {
  return withTenantTx(
    db,
    params.organizationId,
    async (tx) => {
      const [[acct], hideCost] = await Promise.all([
        tx.select().from(accounts).where(and(eq(accounts.id, params.bankAccountId), eq(accounts.organizationId, params.organizationId))).limit(1),
        params.actor
          ? isCostHiddenForActorTx(tx, params.organizationId, params.actor.actorId, params.actor.actorRole, params.actor.permissions, params.actor.hideCostAndMargin)
          : Promise.resolve(false),
      ]);

      if (!acct || !acct.isBankOrCash) {
        throw new NotFoundError('Bank or cash account not found');
      }

      const rawLines = await tx
        .select({
          id: journalLines.id, entryId: journalEntries.id, entryDate: journalEntries.entryDate,
          reversalOfEntryId: journalEntries.reversalOfEntryId,
          voucherType: journalEntries.voucherType, voucherNo: journalEntries.voucherNo,
          reference: journalEntries.reference, description: journalLines.description, memo: journalEntries.memo,
          debitBaseMinor: journalLines.debitBaseMinor, creditBaseMinor: journalLines.creditBaseMinor,
        })
        .from(journalLines)
        .innerJoin(journalEntries, eq(journalLines.journalEntryId, journalEntries.id))
        .where(and(eq(journalLines.accountId, acct.id), inArray(journalEntries.status, ['posted', 'reversed'])))
        .orderBy(asc(journalEntries.entryDate), asc(journalEntries.createdAt), asc(journalLines.lineNo));
      const hiddenIds = hideCost ? await loadHiddenEntryIdsTx(tx, params.organizationId, rawLines) : new Set<string>();
      const allLines = rawLines.filter((l) => !hiddenIds.has(l.entryId));

      let openingMinor = 0n;
      let runningMinor = 0n;
      const netByRow: bigint[] = [];
      const rows: Array<{
        id: string; entryDate: string; voucherType: string; typeLabel: string; voucherNo: string;
        reference: string; description: string; moneyIn: number; moneyOut: number; runningBalance: number;
      }> = [];

      for (const l of allLines) {
        const net = l.debitBaseMinor - l.creditBaseMinor;

        if (params.fromDate && l.entryDate < params.fromDate) {
          openingMinor += net;
          runningMinor += net;
          continue;
        }

        if (params.toDate && l.entryDate > params.toDate) {
          continue;
        }

        runningMinor += net;
        netByRow.push(net);
        rows.push({
          id: l.id, entryDate: l.entryDate, voucherType: l.voucherType,
          typeLabel: BANK_VOUCHER_LABELS[l.voucherType] ?? l.voucherType,
          voucherNo: l.voucherNo, reference: l.reference ?? '', description: l.description || l.memo || '',
          moneyIn: minorToNumber(l.debitBaseMinor), moneyOut: minorToNumber(l.creditBaseMinor),
          runningBalance: minorToNumber(runningMinor),
        });
      }

      const maxVisible = params.maxVisible ?? 500;
      const truncated = rows.length > maxVisible;
      const hiddenCount = truncated ? rows.length - maxVisible : 0;
      const visibleRows = truncated ? rows.slice(hiddenCount) : rows;
      const visibleOpeningMinor = netByRow.slice(0, hiddenCount).reduce((acc, n) => acc + n, openingMinor);

      return {
        account: {
          id: acct.id, code: acct.code, name: acct.name,
          bankName: acct.bankName ?? null, bankAccountNo: acct.bankAccountNo ?? null, iban: acct.iban ?? null,
        },
        openingBalance: minorToNumber(visibleOpeningMinor),
        closingBalance: minorToNumber(runningMinor),
        truncated,
        totalRows: rows.length,
        rows: visibleRows,
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}
