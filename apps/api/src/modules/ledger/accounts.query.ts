import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import {
  accountSections,
  accounts,
  journalEntries,
  journalLines,
  withTenantTx,
  type TallymaticDb,
  type TallymaticTx,
} from '@tallymatic/db';
import { minorToNumber } from '@tallymatic/shared';
import { todayIsoDate } from '../../infra/tenant-context.js';
import { canActorViewBankDetails, isCostHiddenForActorTx, type CostActorContext } from '../pdf/pdf-access.helper.js';
import {
  COST_SENSITIVE_NOMINAL_CODES,
  isCostOnlyJournalEntry,
  resolveEffectiveVoucherType,
} from './cost-mask.helper.js';

export async function queryAccountBalancesMapTx(
  tx: TallymaticTx,
  organizationId: string,
  accountIds?: string[]
): Promise<Map<string, { balanceMinor: bigint; balanceTxnMinor: bigint; lineCount: number }>> {
  const filters = [
    eq(journalLines.organizationId, organizationId),
    inArray(journalEntries.status, ['posted', 'reversed']),
  ];

  if (accountIds && accountIds.length > 0) {
    filters.push(inArray(journalLines.accountId, accountIds));
  }

  const rows = await tx
    .select({
      accountId: journalLines.accountId,
      balanceMinor: sql<string>`COALESCE(SUM(${journalLines.debitBaseMinor} - ${journalLines.creditBaseMinor}), 0)`,
      balanceTxnMinor: sql<string>`COALESCE(SUM(${journalLines.debitTxnMinor} - ${journalLines.creditTxnMinor}), 0)`,
      lineCount: sql<number>`COUNT(*)::int`,
    })
    .from(journalLines)
    .innerJoin(journalEntries, eq(journalLines.journalEntryId, journalEntries.id))
    .where(and(...filters))
    .groupBy(journalLines.accountId);

  return new Map(
    rows.map((r) => [
      r.accountId,
      { balanceMinor: BigInt(r.balanceMinor), balanceTxnMinor: BigInt(r.balanceTxnMinor), lineCount: r.lineCount },
    ])
  );
}

export async function queryMaskedAccountBalancesMapTx(
  tx: TallymaticTx,
  organizationId: string,
  codeByAcctId: Map<string, string>
): Promise<Map<string, { balanceMinor: bigint; balanceTxnMinor: bigint; lineCount: number }>> {
  const rows = await tx
    .select({
      entryId: journalEntries.id,
      voucherType: journalEntries.voucherType,
      reversalOfEntryId: journalEntries.reversalOfEntryId,
      accountId: journalLines.accountId,
      debit: journalLines.debitBaseMinor,
      credit: journalLines.creditBaseMinor,
      debitTxn: journalLines.debitTxnMinor,
      creditTxn: journalLines.creditTxnMinor,
    })
    .from(journalLines)
    .innerJoin(journalEntries, eq(journalLines.journalEntryId, journalEntries.id))
    .where(and(eq(journalLines.organizationId, organizationId), inArray(journalEntries.status, ['posted', 'reversed'])));
  const byEntry = new Map<string, { voucherType: string; reversalOfEntryId: string | null; lines: typeof rows }>();

  for (const r of rows) {
    const existing = byEntry.get(r.entryId) ?? { voucherType: r.voucherType, reversalOfEntryId: r.reversalOfEntryId, lines: [] };

    existing.lines.push(r);
    byEntry.set(r.entryId, existing);
  }

  const out = new Map<string, { balanceMinor: bigint; balanceTxnMinor: bigint; lineCount: number }>();

  for (const entry of byEntry.values()) {
    const effectiveType = resolveEffectiveVoucherType(entry, byEntry);

    if (isCostOnlyJournalEntry(effectiveType, entry.lines.map((l) => codeByAcctId.get(l.accountId) ?? ''))) {
      continue;
    }

    for (const l of entry.lines) {
      const code = codeByAcctId.get(l.accountId) ?? '';

      if (COST_SENSITIVE_NOMINAL_CODES.has(code)) {
        continue;
      }

      const prev = out.get(l.accountId) ?? { balanceMinor: 0n, balanceTxnMinor: 0n, lineCount: 0 };

      out.set(l.accountId, {
        balanceMinor: prev.balanceMinor + l.debit - l.credit,
        balanceTxnMinor: prev.balanceTxnMinor + l.debitTxn - l.creditTxn,
        lineCount: prev.lineCount + 1,
      });
    }
  }

  return out;
}

export async function listChartOfAccounts(
  db: TallymaticDb,
  organizationId: string,
  actor?: CostActorContext
) {
  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const [sectionRows, accountRows, hideCostPolicy] = await Promise.all([
        tx.select().from(accountSections).where(eq(accountSections.organizationId, organizationId)).orderBy(asc(accountSections.code)),
        tx.select().from(accounts).where(eq(accounts.organizationId, organizationId)).orderBy(asc(accounts.code)),
        actor
          ? isCostHiddenForActorTx(tx, organizationId, actor.actorId, actor.actorRole, actor.permissions)
          : Promise.resolve(false),
      ]);
      const hideCost = Boolean(actor?.hideCostAndMargin || hideCostPolicy);
      const canViewBanks = canActorViewBankDetails(actor);
      const codeByAcctId = new Map(accountRows.map((a) => [a.id, a.code]));
      const balanceMap = hideCost
        ? await queryMaskedAccountBalancesMapTx(tx, organizationId, codeByAcctId)
        : await queryAccountBalancesMapTx(tx, organizationId);

      const sectionById = new Map(sectionRows.map((s) => [s.id, s]));
      const mapped = accountRows.map((a) => {
        const hideBank = a.isBankOrCash && !canViewBanks;
        const stats = hideBank ? { balanceMinor: 0n, lineCount: 0 } : (balanceMap.get(a.id) ?? { balanceMinor: 0n, lineCount: 0 });
        const section = sectionById.get(a.sectionId);

        return {
          id: a.id, code: a.code, name: a.name, description: a.description ?? '',
          category: a.category, sectionId: a.sectionId, sectionCode: section?.code ?? '',
          sectionName: section?.name ?? '', currencyCode: a.currencyCode,
          isBankOrCash: a.isBankOrCash, isControlAccount: a.isControlAccount,
          allowPaymentReceipt: a.allowPaymentReceipt, allowOverdraft: a.allowOverdraft,
          bankName: hideBank ? null : (a.bankName ?? null),
          bankAccountNo: hideBank ? null : (a.bankAccountNo ?? null),
          iban: hideBank ? null : (a.iban ?? null),
          isSystemAccount: a.isSystemAccount, status: a.status,
          balanceMinor: stats.balanceMinor.toString(), balance: minorToNumber(stats.balanceMinor),
          lineCount: stats.lineCount,
        };
      });

      return {
        today: todayIsoDate(),
        sections: sectionRows.map((s) => ({ id: s.id, code: s.code, name: s.name, category: s.category })),
        accounts: mapped,
        summary: {
          totalAccounts: mapped.length,
          activeAccounts: mapped.filter((a) => a.status === 'active').length,
          bankAndCashCount: mapped.filter((a) => a.isBankOrCash && a.status === 'active').length,
        },
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}

export async function listActiveBankAccounts(
  db: TallymaticDb,
  organizationId: string,
  actor?: CostActorContext,
  includeFinancialDetails = true
) {
  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const [allAccts, sectionRows, hideCost] = await Promise.all([
        tx.select().from(accounts).where(eq(accounts.organizationId, organizationId)).orderBy(asc(accounts.code)),
        tx.select().from(accountSections).where(and(eq(accountSections.organizationId, organizationId), eq(accountSections.code, '2309'))).limit(1),
        includeFinancialDetails && actor
          ? isCostHiddenForActorTx(tx, organizationId, actor.actorId, actor.actorRole, actor.permissions, actor.hideCostAndMargin)
          : Promise.resolve(false),
      ]);
      const bankRows = allAccts.filter((a) => a.isBankOrCash && a.allowPaymentReceipt && a.status === 'active');
      const ids = bankRows.map((b) => b.id);
      let balanceMap = new Map<string, { balanceMinor: bigint; lineCount: number }>();

      if (includeFinancialDetails && ids.length > 0) {
        balanceMap = hideCost
          ? await queryMaskedAccountBalancesMapTx(tx, organizationId, new Map(allAccts.map((a) => [a.id, a.code])))
          : await queryAccountBalancesMapTx(tx, organizationId, ids);
      }

      return {
        today: todayIsoDate(),
        bankSectionId: sectionRows[0]?.id ?? null,
        accounts: bankRows.map((a) => {
          const bal = includeFinancialDetails ? (balanceMap.get(a.id)?.balanceMinor ?? 0n) : 0n;

          return {
            id: a.id, code: a.code, name: a.name, sectionId: a.sectionId,
            allowPaymentReceipt: a.allowPaymentReceipt, allowOverdraft: a.allowOverdraft,
            bankName: includeFinancialDetails ? (a.bankName ?? null) : null,
            bankAccountNo: includeFinancialDetails ? (a.bankAccountNo ?? null) : null,
            iban: includeFinancialDetails ? (a.iban ?? null) : null,
            isSystemAccount: a.isSystemAccount, balanceMinor: bal.toString(), balance: minorToNumber(bal),
          };
        }),
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}
