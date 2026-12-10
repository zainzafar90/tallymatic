import { and, asc, eq, gt, inArray, or, sql } from 'drizzle-orm';
import type { JournalLineInput } from '@tallymatic/accounting-core';
import { accounts, journalEntries, journalLines, type TallymaticTx } from '@tallymatic/db';
import { formatMinor } from '@tallymatic/shared';
import { DomainError } from '../../infra/errors.js';
import { notPairedFxrSql } from '../fx/fx-bank-pool.helper.js';

export async function assertAccountsAndCashGuardTx(
  tx: TallymaticTx,
  params: {
    organizationId: string;
    baseCurrency: string;
    entryDate: string;
    sourceEntityType?: string;
    lines: JournalLineInput[];
    accountIdMap: Map<string, string>;
    isReversal?: boolean;
  }
): Promise<void> {
  const baseCurrency = params.baseCurrency.toUpperCase();
  const netDeltaById = new Map<string, bigint>();
  const netTxnDeltaById = new Map<string, bigint>();
  const hasNonZeroActivityById = new Set<string>();
  const lineCurrenciesById = new Map<string, Set<string>>();

  for (const line of params.lines) {
    const accountId = params.accountIdMap.get(line.accountCode);

    if (!accountId) {
      continue;
    }

    const prev = netDeltaById.get(accountId) ?? 0n;
    const prevTxn = netTxnDeltaById.get(accountId) ?? 0n;
    const lineDebitTxn = line.debitTxnMinor ?? line.debitBaseMinor;
    const lineCreditTxn = line.creditTxnMinor ?? line.creditBaseMinor;
    const curSet = lineCurrenciesById.get(accountId) ?? new Set<string>();

    curSet.add((line.currencyCode ?? baseCurrency).toUpperCase());
    lineCurrenciesById.set(accountId, curSet);
    netDeltaById.set(accountId, prev + line.debitBaseMinor - line.creditBaseMinor);
    netTxnDeltaById.set(accountId, prevTxn + lineDebitTxn - lineCreditTxn);

    if (lineDebitTxn > 0n || lineCreditTxn > 0n || line.debitBaseMinor > 0n || line.creditBaseMinor > 0n) {
      hasNonZeroActivityById.add(accountId);
    }
  }

  const allIds = [...netDeltaById.keys()];

  if (allIds.length === 0) {
    return;
  }

  /* Lock all referenced accounts in deterministic ID order */
  const lockedAccounts = await tx
    .select({
      id: accounts.id,
      code: accounts.code,
      name: accounts.name,
      status: accounts.status,
      currencyCode: accounts.currencyCode,
      isBankOrCash: accounts.isBankOrCash,
      allowOverdraft: accounts.allowOverdraft,
    })
    .from(accounts)
    .where(and(eq(accounts.organizationId, params.organizationId), inArray(accounts.id, allIds)))
    .orderBy(asc(accounts.id))
    .for('update');

  if (!params.isReversal) {
    const inactive = lockedAccounts.find((a) => a.status !== 'active');

    if (inactive) {
      throw new DomainError(
        `Account ${inactive.code} · ${inactive.name} is inactive and cannot accept postings`,
        400,
        'INACTIVE_ACCOUNT'
      );
    }
  }

  const foreignBankMovedIds: string[] = [];

  for (const acct of lockedAccounts) {
    const acctCurrency = acct.currencyCode.toUpperCase();

    if (acct.isBankOrCash && acctCurrency !== baseCurrency) {
      const seen = lineCurrenciesById.get(acct.id);

      if (seen && [...seen].some((c) => c !== acctCurrency)) {
        throw new DomainError(
          `Foreign bank account ${acct.code} (${acctCurrency}) only accepts ${acctCurrency} postings`,
          400,
          'BANK_CURRENCY_MISMATCH'
        );
      }

      if (params.sourceEntityType !== 'fx_month_end_revaluation' && hasNonZeroActivityById.has(acct.id)) {
        foreignBankMovedIds.push(acct.id);
      }
    }
  }

  if (foreignBankMovedIds.length > 0) {
    const [later] = await tx
      .select({ accountId: journalLines.accountId })
      .from(journalLines)
      .innerJoin(journalEntries, eq(journalLines.journalEntryId, journalEntries.id))
      .where(
        and(
          eq(journalLines.organizationId, params.organizationId),
          inArray(journalLines.accountId, foreignBankMovedIds),
          inArray(journalEntries.status, ['posted', 'reversed']),
          gt(journalEntries.entryDate, params.entryDate),
          notPairedFxrSql(),
          or(
            gt(journalLines.debitTxnMinor, 0n),
            gt(journalLines.creditTxnMinor, 0n),
            gt(journalLines.debitBaseMinor, 0n),
            gt(journalLines.creditBaseMinor, 0n)
          )
        )
      )
      .limit(1);

    if (later) {
      const offending = lockedAccounts.find((a) => a.id === later.accountId);
      const code = offending?.code ?? 'foreign bank';
      const ccy = offending?.currencyCode.toUpperCase() ?? 'FX';

      throw new DomainError(
        `Cannot backdate ${ccy} bank posting on ${params.entryDate} while later postings exist on ${code}`,
        409,
        'BACKDATED_FOREIGN_BANK_POSTING'
      );
    }
  }

  const guardedAccounts = lockedAccounts.filter(
    (a) =>
      a.isBankOrCash &&
      !a.allowOverdraft &&
      ((netDeltaById.get(a.id) ?? 0n) < 0n || (netTxnDeltaById.get(a.id) ?? 0n) < 0n)
  );

  if (guardedAccounts.length === 0) {
    return;
  }

  const guardedIds = guardedAccounts.map((a) => a.id);
  const balanceRows = await tx
    .select({
      accountId: journalLines.accountId,
      balanceMinor: sql<string>`COALESCE(SUM(${journalLines.debitBaseMinor} - ${journalLines.creditBaseMinor}), 0)`,
      balanceTxnMinor: sql<string>`COALESCE(SUM(${journalLines.debitTxnMinor} - ${journalLines.creditTxnMinor}), 0)`,
    })
    .from(journalLines)
    .innerJoin(journalEntries, eq(journalLines.journalEntryId, journalEntries.id))
    .where(
      and(
        eq(journalLines.organizationId, params.organizationId),
        inArray(journalLines.accountId, guardedIds),
        inArray(journalEntries.status, ['posted', 'reversed']),
        notPairedFxrSql()
      )
    )
    .groupBy(journalLines.accountId);
  const balanceById = new Map(
    balanceRows.map((row) => [row.accountId, { base: BigInt(row.balanceMinor), txn: BigInt(row.balanceTxnMinor) }])
  );

  for (const acct of guardedAccounts) {
    const avail = balanceById.get(acct.id) ?? { base: 0n, txn: 0n };
    const deltaBase = netDeltaById.get(acct.id) ?? 0n;
    const deltaTxn = netTxnDeltaById.get(acct.id) ?? 0n;
    const acctCurrency = acct.currencyCode.toUpperCase();

    if (acctCurrency !== baseCurrency && deltaTxn < 0n && avail.txn + deltaTxn < 0n) {
      throw new DomainError(
        `Insufficient ${acctCurrency} balance in ${acct.code} · ${acct.name} for requested outflow of ${formatMinor(-deltaTxn, acctCurrency)}`,
        400,
        'INSUFFICIENT_CASH_BALANCE'
      );
    }

    if (deltaBase < 0n && avail.base + deltaBase < 0n) {
      throw new DomainError(
        `Insufficient balance in ${acct.code} · ${acct.name} for requested outflow of ${formatMinor(-deltaBase, baseCurrency)}`,
        400,
        'INSUFFICIENT_CASH_BALANCE'
      );
    }
  }
}
