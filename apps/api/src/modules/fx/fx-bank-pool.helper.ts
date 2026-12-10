import { and, eq, gt, inArray, lte, or, sql } from 'drizzle-orm';
import { AccountingValidationError, convertTxnToBaseMinor } from '@tallymatic/accounting-core';
import { accounts, journalEntries, journalLines, type TallymaticTx } from '@tallymatic/db';
import type { ExchangeRateInput } from '@tallymatic/shared';
import { DomainError } from '../../infra/errors.js';
import { computeStrictCarryingRelief, deriveUnitRateString, resolveEffectiveExchangeRateTx } from './fx-context.helper.js';

/* Exclude temporary auto-reversing month-end FXR pairs */
export function notPairedFxrSql() {
  return sql`NOT EXISTS (
    SELECT 1 FROM fx_revaluations fr
    WHERE fr.organization_id = ${journalEntries.organizationId}
      AND fr.reversal_journal_entry_id IS NOT NULL
      AND (fr.journal_entry_id = ${journalEntries.id} OR fr.reversal_journal_entry_id = ${journalEntries.id})
  )`;
}

/* Call only after locking accounts row FOR UPDATE */
export async function queryForeignBankPoolTx(
  tx: TallymaticTx,
  organizationId: string,
  bankAccountId: string,
  asOfDate?: string
): Promise<{ balanceTxnMinor: bigint; balanceBaseMinor: bigint }> {
  const clauses = [
    eq(journalLines.organizationId, organizationId),
    eq(journalLines.accountId, bankAccountId),
    inArray(journalEntries.status, ['posted', 'reversed']),
    notPairedFxrSql(),
  ];

  if (asOfDate) {
    clauses.push(lte(journalEntries.entryDate, asOfDate));
  }

  const [row] = await tx
    .select({
      balanceTxnMinor: sql<string>`COALESCE(SUM(${journalLines.debitTxnMinor} - ${journalLines.creditTxnMinor}), 0)`,
      balanceBaseMinor: sql<string>`COALESCE(SUM(${journalLines.debitBaseMinor} - ${journalLines.creditBaseMinor}), 0)`,
    })
    .from(journalLines)
    .innerJoin(journalEntries, eq(journalLines.journalEntryId, journalEntries.id))
    .where(and(...clauses));

  return {
    balanceTxnMinor: BigInt(row?.balanceTxnMinor ?? '0'),
    balanceBaseMinor: BigInt(row?.balanceBaseMinor ?? '0'),
  };
}

export async function assertNoLaterForeignBankTxnTx(
  tx: TallymaticTx,
  params: { organizationId: string; bankAccountId: string; bankCode: string; currencyCode: string; asOfDate: string }
): Promise<void> {
  const [laterRow] = await tx
    .select({ id: journalEntries.id })
    .from(journalLines)
    .innerJoin(journalEntries, eq(journalLines.journalEntryId, journalEntries.id))
    .where(
      and(
        eq(journalLines.organizationId, params.organizationId),
        eq(journalLines.accountId, params.bankAccountId),
        inArray(journalEntries.status, ['posted', 'reversed']),
        gt(journalEntries.entryDate, params.asOfDate),
        notPairedFxrSql(),
        or(gt(journalLines.debitTxnMinor, 0n), gt(journalLines.creditTxnMinor, 0n), gt(journalLines.debitBaseMinor, 0n), gt(journalLines.creditBaseMinor, 0n))
      )
    )
    .limit(1);

  if (laterRow) {
    throw new DomainError(
      `Cannot backdate ${params.currencyCode} bank posting on ${params.asOfDate} while later postings exist on ${params.bankCode}`,
      409,
      'BACKDATED_FOREIGN_BANK_OUTFLOW'
    );
  }
}

export async function resolveForeignBankOutflowTx(
  tx: TallymaticTx,
  params: {
    organizationId: string;
    bankAccount: typeof accounts.$inferSelect;
    paidTxnMinor: bigint;
    asOfDate: string;
    currencyCode: string;
    foreignDigits: number;
    baseDigits: number;
    explicitRate?: ExchangeRateInput;
  }
): Promise<{ relievedBaseMinor: bigint; rateStr: string }> {
  const { organizationId, bankAccount, paidTxnMinor, asOfDate, currencyCode, foreignDigits, baseDigits } = params;

  await assertNoLaterForeignBankTxnTx(tx, {
    organizationId,
    bankAccountId: bankAccount.id,
    bankCode: bankAccount.code,
    currencyCode,
    asOfDate,
  });
  const pool = await queryForeignBankPoolTx(tx, organizationId, bankAccount.id, asOfDate);

  if (!bankAccount.allowOverdraft && pool.balanceTxnMinor < paidTxnMinor) {
    throw new DomainError(
      `Insufficient ${currencyCode} balance in ${bankAccount.code} · ${bankAccount.name}`,
      400,
      'INSUFFICIENT_CASH_BALANCE'
    );
  }

  if (pool.balanceTxnMinor >= paidTxnMinor) {
    const relievedBaseMinor = computeStrictCarryingRelief({
      settledTxnMinor: paidTxnMinor,
      remainingTxnMinor: pool.balanceTxnMinor,
      remainingBaseMinor: pool.balanceBaseMinor,
      label: `${currencyCode} bank ${bankAccount.code}`,
    });

    return {
      relievedBaseMinor,
      rateStr: deriveUnitRateString(relievedBaseMinor, paidTxnMinor, foreignDigits, baseDigits),
    };
  }

  const availTxn = pool.balanceTxnMinor > 0n && pool.balanceBaseMinor > 0n ? pool.balanceTxnMinor : 0n;
  const availBase = availTxn > 0n ? pool.balanceBaseMinor : 0n;
  const shortfallTxn = paidTxnMinor - availTxn;
  const fx = await resolveEffectiveExchangeRateTx(tx, {
    organizationId,
    currencyCode,
    asOfDate,
    explicitRate: params.explicitRate,
  });
  const shortfallBase = convertTxnToBaseMinor(shortfallTxn, fx.rateStr, foreignDigits, baseDigits);

  if (shortfallBase <= 0n) {
    throw new AccountingValidationError(
      `Foreign overdraft draw on ${bankAccount.code} converts to zero base minor units`,
      'FX_CARRYING_BASE_TOO_SMALL'
    );
  }

  const totalBase = availBase + shortfallBase;

  return {
    relievedBaseMinor: totalBase,
    rateStr: deriveUnitRateString(totalBase, paidTxnMinor, foreignDigits, baseDigits),
  };
}

export async function planForeignBankInflowTx(
  tx: TallymaticTx,
  params: {
    organizationId: string;
    bankAccount: typeof accounts.$inferSelect;
    inflowTxnMinor: bigint;
    inflowBaseMinor: bigint;
    asOfDate: string;
    currencyCode: string;
    foreignDigits: number;
    baseDigits: number;
  }
): Promise<{ bankDebitBaseMinor: bigint; realizedFxDiffMinor: bigint; rateStr: string }> {
  const { organizationId, bankAccount, inflowTxnMinor, inflowBaseMinor, asOfDate, currencyCode, foreignDigits, baseDigits } = params;

  await assertNoLaterForeignBankTxnTx(tx, {
    organizationId,
    bankAccountId: bankAccount.id,
    bankCode: bankAccount.code,
    currencyCode,
    asOfDate,
  });
  const pool = await queryForeignBankPoolTx(tx, organizationId, bankAccount.id, asOfDate);

  if (pool.balanceTxnMinor >= 0n) {
    return {
      bankDebitBaseMinor: inflowBaseMinor,
      realizedFxDiffMinor: 0n,
      rateStr: deriveUnitRateString(inflowBaseMinor, inflowTxnMinor, foreignDigits, baseDigits),
    };
  }

  const overdraftTxn = -pool.balanceTxnMinor;
  const overdraftBase = -pool.balanceBaseMinor;
  const repayTxn = inflowTxnMinor < overdraftTxn ? inflowTxnMinor : overdraftTxn;
  const repayCarryingBase = computeStrictCarryingRelief({
    settledTxnMinor: repayTxn,
    remainingTxnMinor: overdraftTxn,
    remainingBaseMinor: overdraftBase,
    label: `${currencyCode} bank overdraft ${bankAccount.code}`,
  });
  const repayPaidBase =
    repayTxn === inflowTxnMinor
      ? inflowBaseMinor
      : (inflowBaseMinor * repayTxn + inflowTxnMinor / 2n) / inflowTxnMinor;
  const excessTxn = inflowTxnMinor - repayTxn;
  const excessBase = inflowBaseMinor - repayPaidBase;

  if (excessTxn > 0n && excessBase <= 0n) {
    throw new AccountingValidationError(
      `Excess ${currencyCode} inflow beyond overdraft converts to zero base minor units`,
      'FX_CARRYING_BASE_TOO_SMALL'
    );
  }

  const bankDebitBaseMinor = repayCarryingBase + excessBase;
  /* Positive = gain (settled liability for less base than carried) */
  const realizedFxDiffMinor = repayCarryingBase - repayPaidBase;

  return {
    bankDebitBaseMinor,
    realizedFxDiffMinor,
    rateStr: deriveUnitRateString(bankDebitBaseMinor, inflowTxnMinor, foreignDigits, baseDigits),
  };
}
