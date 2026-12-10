import { asc, desc, eq, inArray } from 'drizzle-orm';
import {
  accounts,
  exchangeRates,
  fxRevaluations,
  journalEntries,
  journalLines,
  organizations,
  withTenantTx,
  type TallymaticDb,
} from '@tallymatic/db';
import { CURRENCIES_148, minorToNumber } from '@tallymatic/shared';
import { todayIsoDate } from '../../infra/tenant-context.js';
import { queryMaskedAccountBalancesMapTx } from '../ledger/accounts.query.js';
import { canActorViewBankDetails, isCostHiddenForActorTx, type CostActorContext } from '../pdf/pdf-access.helper.js';

export async function getFxOverview(db: TallymaticDb, organizationId: string, actor?: CostActorContext) {
  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const [[org], rateRows, revalRows, acctRows, entryRows, lineRows, hideCost] = await Promise.all([
        tx.select().from(organizations).where(eq(organizations.id, organizationId)).limit(1),
        tx
          .select()
          .from(exchangeRates)
          .orderBy(desc(exchangeRates.effectiveDate), asc(exchangeRates.currencyCode)),
        tx
          .select()
          .from(fxRevaluations)
          .orderBy(desc(fxRevaluations.revaluationDate), desc(fxRevaluations.createdAt))
          .limit(50),
        tx.select().from(accounts).orderBy(asc(accounts.code)),
        tx
          .select({ id: journalEntries.id })
          .from(journalEntries)
          .where(inArray(journalEntries.status, ['posted', 'reversed'])),
        tx.select().from(journalLines),
        actor
          ? isCostHiddenForActorTx(tx, organizationId, actor.actorId, actor.actorRole, actor.permissions, actor.hideCostAndMargin)
          : Promise.resolve(false),
      ]);

      const activeIds = new Set(entryRows.map((e) => e.id));
      const canViewBanks = canActorViewBankDetails(actor);
      const baseBalByAcctId = new Map<string, bigint>();
      const txnBalByAcctId = new Map<string, bigint>();

      if (!canViewBanks) {
        /* Omit bank balances without bank_accounts:view */
      } else if (hideCost) {
        const masked = await queryMaskedAccountBalancesMapTx(tx, organizationId, new Map(acctRows.map((a) => [a.id, a.code])));

        for (const [id, stat] of masked.entries()) {
          baseBalByAcctId.set(id, stat.balanceMinor);
          txnBalByAcctId.set(id, stat.balanceTxnMinor);
        }
      } else {
        for (const line of lineRows) {
          if (!activeIds.has(line.journalEntryId)) {
            continue;
          }

          baseBalByAcctId.set(
            line.accountId,
            (baseBalByAcctId.get(line.accountId) ?? 0n) + line.debitBaseMinor - line.creditBaseMinor
          );
          txnBalByAcctId.set(
            line.accountId,
            (txnBalByAcctId.get(line.accountId) ?? 0n) + line.debitTxnMinor - line.creditTxnMinor
          );
        }
      }

      const acctById = new Map(acctRows.map((a) => [a.id, a]));
      const latestRates = new Map<string, typeof exchangeRates.$inferSelect>();

      for (const row of rateRows) {
        if (!latestRates.has(row.currencyCode)) {
          latestRates.set(row.currencyCode, row);
        }
      }

      return {
        today: todayIsoDate(),
        baseCurrency: org?.baseCurrency ?? 'PKR',
        supportedCurrencyCount: CURRENCIES_148.length,
        currencies: CURRENCIES_148,
        rates: [...latestRates.values()].map((r) => ({
          id: r.id,
          currencyCode: r.currencyCode,
          effectiveDate: r.effectiveDate,
          rateToBase: Number(r.rateToBase),
          source: r.source,
        })),
        monetaryAccounts: acctRows
          .filter((a) => a.isBankOrCash && a.status === 'active')
          .map((a) => {
            const baseMinor = baseBalByAcctId.get(a.id) ?? 0n;
            const txnMinor = txnBalByAcctId.get(a.id) ?? baseMinor;

            return {
              id: a.id,
              code: a.code,
              name: a.name,
              currencyCode: a.currencyCode,
              foreignBalanceMinor: txnMinor.toString(),
              foreignBalance: minorToNumber(txnMinor),
              baseBalanceMinor: baseMinor.toString(),
              baseBalance: minorToNumber(baseMinor),
            };
          }),
        revaluations: hideCost
          ? []
          : revalRows
              .filter((rev) => {
                const acct = acctById.get(rev.accountId);

                return canViewBanks || (acct ? !acct.isBankOrCash : false);
              })
              .map((rev) => {
                const acct = acctById.get(rev.accountId);

                return {
                  id: rev.id,
                  voucherNo: rev.voucherNo,
                  revaluationDate: rev.revaluationDate,
                  revaluationKind: rev.revaluationKind,
                  reversalDate: rev.reversalDate,
                  accountCode: acct?.code ?? '',
                  accountName: acct?.name ?? 'Account',
                  currencyCode: rev.currencyCode,
                  foreignBalance: minorToNumber(rev.foreignBalanceMinor),
                  closingRate: Number(rev.closingRate),
                  gainLoss: minorToNumber(rev.gainLossMinor),
                  gainLossMinor: rev.gainLossMinor.toString(),
                  notes: rev.notes,
                };
              }),
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}
