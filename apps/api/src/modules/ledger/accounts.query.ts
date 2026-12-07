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

export async function queryAccountBalancesMapTx(
  tx: TallymaticTx,
  organizationId: string,
  accountIds?: string[]
): Promise<Map<string, { balanceMinor: bigint; lineCount: number }>> {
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
      lineCount: sql<number>`COUNT(*)::int`,
    })
    .from(journalLines)
    .innerJoin(journalEntries, eq(journalLines.journalEntryId, journalEntries.id))
    .where(and(...filters))
    .groupBy(journalLines.accountId);

  return new Map(
    rows.map((r) => [r.accountId, { balanceMinor: BigInt(r.balanceMinor), lineCount: r.lineCount }])
  );
}

export async function listChartOfAccounts(db: TallymaticDb, organizationId: string) {
  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const [sectionRows, accountRows, balanceMap] = await Promise.all([
        tx.select().from(accountSections).where(eq(accountSections.organizationId, organizationId)).orderBy(asc(accountSections.code)),
        tx.select().from(accounts).where(eq(accounts.organizationId, organizationId)).orderBy(asc(accounts.code)),
        queryAccountBalancesMapTx(tx, organizationId),
      ]);

      const sectionById = new Map(sectionRows.map((s) => [s.id, s]));
      const mapped = accountRows.map((a) => {
        const stats = balanceMap.get(a.id) ?? { balanceMinor: 0n, lineCount: 0 };
        const section = sectionById.get(a.sectionId);

        return {
          id: a.id, code: a.code, name: a.name, description: a.description ?? '',
          category: a.category, sectionId: a.sectionId, sectionCode: section?.code ?? '',
          sectionName: section?.name ?? '', currencyCode: a.currencyCode,
          isBankOrCash: a.isBankOrCash, isControlAccount: a.isControlAccount,
          allowPaymentReceipt: a.allowPaymentReceipt, allowOverdraft: a.allowOverdraft,
          bankName: a.bankName ?? null, bankAccountNo: a.bankAccountNo ?? null, iban: a.iban ?? null,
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

export async function listActiveBankAccounts(db: TallymaticDb, organizationId: string) {
  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const [bankRows, sectionRows] = await Promise.all([
        tx.select().from(accounts).where(and(eq(accounts.organizationId, organizationId), eq(accounts.isBankOrCash, true), eq(accounts.allowPaymentReceipt, true), eq(accounts.status, 'active'))).orderBy(asc(accounts.code)),
        tx.select().from(accountSections).where(and(eq(accountSections.organizationId, organizationId), eq(accountSections.code, '2309'))).limit(1),
      ]);
      const ids = bankRows.map((b) => b.id);
      const balanceMap = ids.length > 0 ? await queryAccountBalancesMapTx(tx, organizationId, ids) : new Map();

      return {
        today: todayIsoDate(),
        bankSectionId: sectionRows[0]?.id ?? null,
        accounts: bankRows.map((a) => {
          const bal = balanceMap.get(a.id)?.balanceMinor ?? 0n;

          return {
            id: a.id, code: a.code, name: a.name, sectionId: a.sectionId,
            allowPaymentReceipt: a.allowPaymentReceipt, allowOverdraft: a.allowOverdraft,
            bankName: a.bankName ?? null, bankAccountNo: a.bankAccountNo ?? null, iban: a.iban ?? null,
            isSystemAccount: a.isSystemAccount, balanceMinor: bal.toString(), balance: minorToNumber(bal),
          };
        }),
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}
