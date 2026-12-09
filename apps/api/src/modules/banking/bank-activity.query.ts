import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import {
  accounts, journalEntries, journalLines, withTenantTx, type TallymaticDb,
} from '@tallymatic/db';
import { minorToNumber } from '@tallymatic/shared';
import { BANK_VOUCHER_LABELS, loadHiddenEntryIdsTx } from './bank-hidden-entries.helper.js';
import { windowLedgerRows } from './bank-ledger-window.helper.js';

export { BANK_VOUCHER_LABELS };
import { NotFoundError } from '../../infra/errors.js';
import { isCostHiddenForActorTx, type CostActorContext } from '../pdf/pdf-access.helper.js';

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
  params: { organizationId: string; bankAccountId: string; fromDate?: string; toDate?: string; maxVisible?: number; limit?: number; offset?: number; actor?: CostActorContext }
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
      let totalInMinor = 0n;
      let totalOutMinor = 0n;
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
        totalInMinor += l.debitBaseMinor;
        totalOutMinor += l.creditBaseMinor;
        netByRow.push(net);
        rows.push({
          id: l.id, entryDate: l.entryDate, voucherType: l.voucherType,
          typeLabel: BANK_VOUCHER_LABELS[l.voucherType] ?? l.voucherType,
          voucherNo: l.voucherNo, reference: l.reference ?? '', description: l.description || l.memo || '',
          moneyIn: minorToNumber(l.debitBaseMinor), moneyOut: minorToNumber(l.creditBaseMinor),
          runningBalance: minorToNumber(runningMinor),
        });
      }

      const win = windowLedgerRows(rows, netByRow, openingMinor, params.limit ?? params.maxVisible ?? 500, params.offset ?? 0);

      return {
        account: {
          id: acct.id, code: acct.code, name: acct.name,
          bankName: acct.bankName ?? null, bankAccountNo: acct.bankAccountNo ?? null, iban: acct.iban ?? null,
        },
        openingBalance: minorToNumber(win.openingMinor),
        closingBalance: minorToNumber(win.closingMinor),
        endingBalance: minorToNumber(runningMinor),
        truncated: win.rows.length < rows.length,
        totalRows: rows.length,
        totalMoneyIn: minorToNumber(totalInMinor),
        totalMoneyOut: minorToNumber(totalOutMinor),
        rows: win.rows,
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}
