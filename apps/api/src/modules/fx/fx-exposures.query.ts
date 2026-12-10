import { and, eq, inArray, lte, ne } from 'drizzle-orm';
import {
  accounts, journalEntries, journalLines, suppliers, withTenantTx, type TallymaticDb, type TallymaticTx,
} from '@tallymatic/db';
import { CURRENCY_BY_CODE, minorToNumber } from '@tallymatic/shared';
import { todayIsoDate } from '../../infra/tenant-context.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';
import { resolveOrgBaseCurrencyTx } from './fx-context.helper.js';

export interface FxExposureItem {
  kind: 'bank_account' | 'ap_control' | 'lc_liability';
  accountId: string;
  accountCode: string;
  accountName: string;
  partyId: string | null;
  partyName: string | null;
  currencyCode: string;
  foreignDigits: number;
  foreignBalanceMinor: bigint;
  historicalBaseMinor: bigint;
}

export async function collectFxExposuresTx(
  tx: TallymaticTx,
  organizationId: string,
  asOfDate: string,
  canViewBanks: boolean
): Promise<{ baseCurrency: string; baseDigits: number; exposures: FxExposureItem[] }> {
  const { baseCurrency, baseDigits } = await resolveOrgBaseCurrencyTx(tx, organizationId);
  const [acctRows, supRows, entryRows, lineRows] = await Promise.all([
    tx.select().from(accounts).where(eq(accounts.organizationId, organizationId)),
    tx.select({ id: suppliers.id, name: suppliers.businessName }).from(suppliers).where(eq(suppliers.organizationId, organizationId)),
    tx.select({
      id: journalEntries.id,
      voucherType: journalEntries.voucherType,
      reversalOfEntryId: journalEntries.reversalOfEntryId,
    }).from(journalEntries)
      .where(and(eq(journalEntries.organizationId, organizationId), inArray(journalEntries.status, ['posted', 'reversed']), lte(journalEntries.entryDate, asOfDate))),
    tx.select({ line: journalLines })
      .from(journalLines)
      .innerJoin(journalEntries, eq(journalLines.journalEntryId, journalEntries.id))
      .where(
        and(
          eq(journalLines.organizationId, organizationId),
          ne(journalLines.currencyCode, baseCurrency),
          inArray(journalEntries.status, ['posted', 'reversed']),
          lte(journalEntries.entryDate, asOfDate)
        )
      ),
  ]);
  const entryById = new Map(entryRows.map((e) => [e.id, e]));
  const vpEntryIds = new Set(entryRows.filter((e) => e.voucherType === 'VP' || e.voucherType === 'VPW').map((e) => e.id));
  const acctById = new Map(acctRows.map((a) => [a.id, a]));
  const apAcct = acctRows.find((a) => a.code === NOMINAL_CODES.TRADE_CREDITORS);
  const lcAcct = acctRows.find((a) => a.code === NOMINAL_CODES.LC_LIABILITY);
  const supNameById = new Map(supRows.map((s) => [s.id, s.name]));
  const bankAgg = new Map<string, { foreign: bigint; base: bigint }>();
  const apAgg = new Map<string, { partyId: string | null; ccy: string; foreign: bigint; base: bigint }>();
  const lcAgg = new Map<string, { partyId: string | null; ccy: string; foreign: bigint; base: bigint }>();

  for (const { line } of lineRows) {
    const entry = entryById.get(line.journalEntryId);

    if (!entry) {
      continue;
    }

    const ccy = line.currencyCode.toUpperCase();

    if (ccy === baseCurrency) {
      continue;
    }

    const acct = acctById.get(line.accountId);

    if (!acct) {
      continue;
    }

    const netForeign = line.debitTxnMinor - line.creditTxnMinor;
    const netBase = line.debitBaseMinor - line.creditBaseMinor;

    if (canViewBanks && acct.isBankOrCash && acct.currencyCode.toUpperCase() === ccy) {
      const prev = bankAgg.get(acct.id) ?? { foreign: 0n, base: 0n };

      bankAgg.set(acct.id, { foreign: prev.foreign + netForeign, base: prev.base + netBase });
    } else if (apAcct && acct.id === apAcct.id) {
      /* Skip unapplied VP advance & its reversal (IFRIC 22) */
      const isAdvanceLine =
        !line.businessUnitId &&
        line.partyType === 'supplier' &&
        (vpEntryIds.has(entry.id) || (entry.reversalOfEntryId !== null && vpEntryIds.has(entry.reversalOfEntryId)));

      if (isAdvanceLine) {
        continue;
      }

      const key = `${line.partyId ?? 'general'}::${ccy}`;
      const prev = apAgg.get(key) ?? { partyId: line.partyId ?? null, ccy, foreign: 0n, base: 0n };

      apAgg.set(key, { ...prev, foreign: prev.foreign + netForeign, base: prev.base + netBase });
    } else if (lcAcct && acct.id === lcAcct.id) {
      const key = `${line.partyId ?? 'general'}::${ccy}`;
      const prev = lcAgg.get(key) ?? { partyId: line.partyId ?? null, ccy, foreign: 0n, base: 0n };

      lcAgg.set(key, { ...prev, foreign: prev.foreign + netForeign, base: prev.base + netBase });
    }
  }

  const exposures: FxExposureItem[] = [];

  for (const [acctId, sums] of bankAgg) {
    if (sums.foreign === 0n) {
      continue;
    }

    const acct = acctById.get(acctId);

    if (!acct) {
      continue;
    }

    const ccy = acct.currencyCode.toUpperCase();

    exposures.push({
      kind: 'bank_account', accountId: acct.id, accountCode: acct.code, accountName: acct.name,
      partyId: null, partyName: null, currencyCode: ccy,
      foreignDigits: CURRENCY_BY_CODE.get(ccy)?.minorDigits ?? 2,
      foreignBalanceMinor: sums.foreign, historicalBaseMinor: sums.base,
    });
  }

  if (apAcct) {
    for (const item of apAgg.values()) {
      if (item.foreign >= 0n) {
        continue;
      }

      exposures.push({
        kind: 'ap_control', accountId: apAcct.id, accountCode: apAcct.code, accountName: apAcct.name,
        partyId: item.partyId, partyName: item.partyId ? (supNameById.get(item.partyId) ?? 'Supplier') : null,
        currencyCode: item.ccy, foreignDigits: CURRENCY_BY_CODE.get(item.ccy)?.minorDigits ?? 2,
        foreignBalanceMinor: item.foreign, historicalBaseMinor: item.base,
      });
    }
  }

  if (lcAcct) {
    for (const item of lcAgg.values()) {
      if (item.foreign >= 0n) {
        continue;
      }

      exposures.push({
        kind: 'lc_liability', accountId: lcAcct.id, accountCode: lcAcct.code, accountName: lcAcct.name,
        partyId: item.partyId, partyName: item.partyId ? (supNameById.get(item.partyId) ?? 'Supplier') : null,
        currencyCode: item.ccy, foreignDigits: CURRENCY_BY_CODE.get(item.ccy)?.minorDigits ?? 2,
        foreignBalanceMinor: item.foreign, historicalBaseMinor: item.base,
      });
    }
  }

  return { baseCurrency, baseDigits, exposures };
}

export async function listFxExposures(
  db: TallymaticDb,
  params: { organizationId: string; asOfDate?: string; canViewBanks?: boolean }
) {
  const cutoff = params.asOfDate ?? todayIsoDate();

  return withTenantTx(
    db,
    params.organizationId,
    async (tx) => {
      const { baseCurrency, baseDigits, exposures } = await collectFxExposuresTx(tx, params.organizationId, cutoff, params.canViewBanks !== false);

      return {
        asOfDate: cutoff,
        baseCurrency,
        exposures: exposures.map((e) => ({
          kind: e.kind,
          accountCode: e.accountCode,
          accountName: e.accountName,
          partyId: e.partyId,
          partyName: e.partyName,
          currencyCode: e.currencyCode,
          foreignBalance: minorToNumber(e.foreignBalanceMinor, e.foreignDigits),
          historicalBase: minorToNumber(e.historicalBaseMinor, baseDigits),
        })),
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}
