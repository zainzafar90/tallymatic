import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { JournalLineInput } from '@tallymatic/accounting-core';
import { accounts, journalEntries, journalLines, type TallymaticTx } from '@tallymatic/db';
import { formatMinor } from '@tallymatic/shared';
import { DomainError } from '../../infra/errors.js';

export async function assertAccountsAndCashGuardTx(
  tx: TallymaticTx,
  params: {
    organizationId: string;
    lines: JournalLineInput[];
    accountIdMap: Map<string, string>;
    isReversal?: boolean;
  }
): Promise<void> {
  const netDeltaById = new Map<string, bigint>();

  for (const line of params.lines) {
    const accountId = params.accountIdMap.get(line.accountCode);

    if (!accountId) {
      continue;
    }

    const prev = netDeltaById.get(accountId) ?? 0n;

    netDeltaById.set(accountId, prev + line.debitBaseMinor - line.creditBaseMinor);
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

  const guardedAccounts = lockedAccounts.filter(
    (a) => a.isBankOrCash && !a.allowOverdraft && (netDeltaById.get(a.id) ?? 0n) < 0n
  );

  if (guardedAccounts.length === 0) {
    return;
  }

  const guardedIds = guardedAccounts.map((a) => a.id);
  const balanceRows = await tx
    .select({
      accountId: journalLines.accountId,
      balanceMinor: sql<string>`COALESCE(SUM(${journalLines.debitBaseMinor} - ${journalLines.creditBaseMinor}), 0)`,
    })
    .from(journalLines)
    .innerJoin(journalEntries, eq(journalLines.journalEntryId, journalEntries.id))
    .where(
      and(
        eq(journalLines.organizationId, params.organizationId),
        inArray(journalLines.accountId, guardedIds),
        inArray(journalEntries.status, ['posted', 'reversed'])
      )
    )
    .groupBy(journalLines.accountId);

  const balanceById = new Map(balanceRows.map((row) => [row.accountId, BigInt(row.balanceMinor)]));

  for (const acct of guardedAccounts) {
    const available = balanceById.get(acct.id) ?? 0n;
    const delta = netDeltaById.get(acct.id) ?? 0n;

    if (available + delta < 0n) {
      throw new DomainError(
        `Insufficient balance in ${acct.code} · ${acct.name}: available ${formatMinor(available)}, outflow ${formatMinor(-delta)}`,
        400,
        'INSUFFICIENT_CASH_BALANCE'
      );
    }
  }
}
