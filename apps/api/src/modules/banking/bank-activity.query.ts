import { and, desc, eq, inArray } from 'drizzle-orm';
import {
  accounts, journalEntries, journalLines, withTenantTx, type TezAccountDb,
} from '@tezaccount/db';
import { CURRENCY_BY_CODE, minorToNumber } from '@tezaccount/shared';
import { BANK_VOUCHER_LABELS, loadHiddenEntryIdsTx, loadHiddenLedgerEntryIdsTx } from './bank-hidden-entries.helper.js';
import { queryBankLedgerPageTx } from './bank-ledger-page.query.js';

export { BANK_VOUCHER_LABELS };
import { NotFoundError } from '../../infra/errors.js';
import { resolveOrgBaseCurrencyTx } from '../fx/fx-context.helper.js';
import { isCostHiddenForActorTx, type CostActorContext } from '../pdf/pdf-access.helper.js';

export async function getRecentBankActivity(
  db: TezAccountDb,
  organizationId: string,
  actor?: CostActorContext
) {
  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const [bankRows, hideCost] = await Promise.all([
        tx.select({ id: accounts.id, code: accounts.code, name: accounts.name, currencyCode: accounts.currencyCode })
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
          description: journalLines.description, debitTxnMinor: journalLines.debitTxnMinor,
          creditTxnMinor: journalLines.creditTxnMinor, debitBaseMinor: journalLines.debitBaseMinor,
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
        rows: lines.map((l) => {
          const bank = bankById.get(l.accountId);

          return {
            id: l.lineId, entryDate: l.entryDate, bankAccountId: l.accountId,
            bankAccountName: bank?.name ?? 'Bank / Cash',
            currencyCode: bank?.currencyCode ?? 'PKR',
            voucherType: l.voucherType, typeLabel: BANK_VOUCHER_LABELS[l.voucherType] ?? l.voucherType,
            voucherNo: l.voucherNo, reference: l.reference ?? '', description: l.description || l.memo || '',
            moneyInTxn: minorToNumber(l.debitTxnMinor, CURRENCY_BY_CODE.get((bank?.currencyCode ?? 'PKR').toUpperCase())?.minorDigits ?? 2), moneyOutTxn: minorToNumber(l.creditTxnMinor, CURRENCY_BY_CODE.get((bank?.currencyCode ?? 'PKR').toUpperCase())?.minorDigits ?? 2),
            moneyIn: minorToNumber(l.debitBaseMinor), moneyOut: minorToNumber(l.creditBaseMinor),
          };
        }),
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}

export async function getBankAccountLedger(
  db: TezAccountDb,
  params: { organizationId: string; bankAccountId: string; fromDate?: string; toDate?: string; maxVisible?: number; limit?: number; offset?: number; actor?: CostActorContext }
) {
  return withTenantTx(
    db,
    params.organizationId,
    async (tx) => {
      const [[acct], hideCost, { baseCurrency }] = await Promise.all([
        tx.select().from(accounts).where(and(eq(accounts.id, params.bankAccountId), eq(accounts.organizationId, params.organizationId))).limit(1),
        params.actor
          ? isCostHiddenForActorTx(tx, params.organizationId, params.actor.actorId, params.actor.actorRole, params.actor.permissions, params.actor.hideCostAndMargin)
          : Promise.resolve(false),
        resolveOrgBaseCurrencyTx(tx, params.organizationId),
      ]);

      if (!acct || !acct.isBankOrCash) {
        throw new NotFoundError('Bank or cash account not found');
      }

      const hiddenEntryIds = hideCost ? await loadHiddenLedgerEntryIdsTx(tx, params.organizationId, acct.id) : [];
      const isForeign = acct.currencyCode.toUpperCase() !== baseCurrency;
      const page = await queryBankLedgerPageTx(tx, {
        organizationId: params.organizationId, accountId: acct.id, fromDate: params.fromDate, toDate: params.toDate,
        limit: params.limit ?? params.maxVisible ?? 500, offset: params.offset ?? 0, hiddenEntryIds,
        useTxnAmounts: isForeign,
      });

      return {
        account: {
          id: acct.id, code: acct.code, name: acct.name, currencyCode: acct.currencyCode,
          bankName: acct.bankName ?? null, bankAccountNo: acct.bankAccountNo ?? null, iban: acct.iban ?? null,
        },
        openingBalance: minorToNumber(page.openingMinor, CURRENCY_BY_CODE.get(acct.currencyCode.toUpperCase())?.minorDigits ?? 2),
        closingBalance: minorToNumber(page.closingMinor, CURRENCY_BY_CODE.get(acct.currencyCode.toUpperCase())?.minorDigits ?? 2),
        endingBalance: minorToNumber(page.endingMinor, CURRENCY_BY_CODE.get(acct.currencyCode.toUpperCase())?.minorDigits ?? 2),
        truncated: page.rows.length < page.totalRows,
        totalRows: page.totalRows,
        totalMoneyIn: minorToNumber(page.totalInMinor, CURRENCY_BY_CODE.get(acct.currencyCode.toUpperCase())?.minorDigits ?? 2),
        totalMoneyOut: minorToNumber(page.totalOutMinor, CURRENCY_BY_CODE.get(acct.currencyCode.toUpperCase())?.minorDigits ?? 2),
        rows: page.rows.map((r) => ({
          id: r.id, entryDate: r.entryDate, voucherType: r.voucherType,
          typeLabel: BANK_VOUCHER_LABELS[r.voucherType] ?? r.voucherType,
          voucherNo: r.voucherNo, reference: r.reference ?? '', description: r.description || r.memo || '',
          moneyIn: minorToNumber(r.debitMinor, CURRENCY_BY_CODE.get(acct.currencyCode.toUpperCase())?.minorDigits ?? 2), moneyOut: minorToNumber(r.creditMinor, CURRENCY_BY_CODE.get(acct.currencyCode.toUpperCase())?.minorDigits ?? 2),
          runningBalance: minorToNumber(r.runningMinor, CURRENCY_BY_CODE.get(acct.currencyCode.toUpperCase())?.minorDigits ?? 2),
        })),
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}
