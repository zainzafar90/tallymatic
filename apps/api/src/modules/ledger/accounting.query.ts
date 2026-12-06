import { desc, eq } from 'drizzle-orm';
import {
  computeProfitAndLoss,
  computeTrialBalance,
  type JournalEntryRecord,
  type LedgerAccount,
} from '@tallymatic/accounting-core';
import {
  accounts,
  auditLogs,
  businessUnits,
  interUnitClearingEntries,
  journalEntries,
  journalLines,
  withTenantTx,
  type TallymaticDb,
} from '@tallymatic/db';
import {
  minorToNumber,
  type AccountCategory,
  type AccountingBasis,
  type JournalStatus,
  type VoucherType,
} from '@tallymatic/shared';

export async function getTrialBalanceFromPg(db: TallymaticDb, organizationId: string) {
  return withTenantTx(db, organizationId, async (tx) => {
    const acctRows = await tx.select().from(accounts);
    const entryRows = await tx.select().from(journalEntries);
    const lineRows = await tx.select().from(journalLines);
    return computeTrialBalance(
      assembleEntries(entryRows, lineRows, new Map(acctRows.map((a) => [a.id, a.code]))),
      new Map<string, LedgerAccount>(
        acctRows.map((a) => [a.code, { code: a.code, name: a.name, category: a.category as AccountCategory }])
      )
    );
  });
}

function assembleEntries(
  entryRows: Array<typeof journalEntries.$inferSelect>,
  lineRows: Array<typeof journalLines.$inferSelect>,
  codeByAccountId: Map<string, string>
): JournalEntryRecord[] {
  const linesByEntry = new Map<string, Array<typeof journalLines.$inferSelect>>();
  for (const line of lineRows) {
    const list = linesByEntry.get(line.journalEntryId) ?? [];
    list.push(line);
    linesByEntry.set(line.journalEntryId, list);
  }

  return entryRows.map((entry) => ({
    id: entry.id,
    organizationId: entry.organizationId,
    voucherType: entry.voucherType as VoucherType,
    voucherNo: entry.voucherNo,
    entryDate: entry.entryDate,
    reference: entry.reference ?? undefined,
    memo: entry.memo ?? undefined,
    status: entry.status as JournalStatus,
    lines: (linesByEntry.get(entry.id) ?? []).map((line) => ({
      accountCode: codeByAccountId.get(line.accountId) ?? '000000',
      description: line.description ?? undefined,
      debitBaseMinor: line.debitBaseMinor,
      creditBaseMinor: line.creditBaseMinor,
      businessUnitId: line.businessUnitId ?? undefined,
      cashSettledAt: line.cashSettledAt?.toISOString(),
    })),
  }));
}

export async function getAccountingStatements(
  db: TallymaticDb,
  organizationId: string,
  basis: AccountingBasis = 'accrual',
  businessUnitId?: string
) {
  return withTenantTx(db, organizationId, async (tx) => {
    const acctRows = await tx.select().from(accounts);
    const entryRows = await tx.select().from(journalEntries).orderBy(desc(journalEntries.createdAt));
    const lineRows = await tx.select().from(journalLines);
    const unitRows = await tx.select().from(businessUnits);
    const clearingRows = await tx.select().from(interUnitClearingEntries).orderBy(desc(interUnitClearingEntries.createdAt));
    const auditRows = await tx.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(40);

    const codeById = new Map(acctRows.map((a) => [a.id, a.code]));
    const nameByCode = new Map(acctRows.map((a) => [a.code, a.name]));
    const unitNameById = new Map(unitRows.map((u) => [u.id, u.name]));
    const accountMap = new Map<string, LedgerAccount>(
      acctRows.map((a) => [a.code, { code: a.code, name: a.name, category: a.category as AccountCategory }])
    );

    const entries = assembleEntries(entryRows, lineRows, codeById);
    const tb = computeTrialBalance(entries, accountMap, { basis, businessUnitId });
    const pnl = computeProfitAndLoss(entries, accountMap, { basis, businessUnitId });

    const nominalRows = entries.flatMap((entry) =>
      entry.lines
        .filter((line) => !businessUnitId || line.businessUnitId === businessUnitId)
        .map((line) => ({
          entryId: entry.id,
          voucherType: entry.voucherType,
          voucherNo: entry.voucherNo,
          date: entry.entryDate,
          reference: entry.reference ?? '',
          accountCode: line.accountCode,
          accountName: nameByCode.get(line.accountCode) ?? line.accountCode,
          businessUnitName: line.businessUnitId ? (unitNameById.get(line.businessUnitId) ?? 'Shared') : 'Shared',
          description: line.description ?? entry.memo ?? '',
          debit: minorToNumber(line.debitBaseMinor),
          credit: minorToNumber(line.creditBaseMinor),
        }))
    );

    return {
      basis,
      businessUnitId: businessUnitId ?? null,
      trialBalance: {
        isBalanced: tb.isBalanced,
        totalGrossDebit: minorToNumber(tb.totalGrossDebitMinor),
        totalGrossCredit: minorToNumber(tb.totalGrossCreditMinor),
        totalClosingDebit: minorToNumber(tb.totalClosingDebitMinor),
        totalClosingCredit: minorToNumber(tb.totalClosingCreditMinor),
        rows: tb.rows.map((row) => ({
          accountCode: row.accountCode,
          accountName: row.accountName,
          category: row.category,
          grossDebit: minorToNumber(row.grossDebitMinor),
          grossCredit: minorToNumber(row.grossCreditMinor),
          netDebit: minorToNumber(row.netDebitMinor),
          netCredit: minorToNumber(row.netCreditMinor),
        })),
      },
      profitAndLoss: {
        revenue: minorToNumber(pnl.revenueMinor),
        costOfSales: minorToNumber(pnl.costOfSalesMinor),
        grossProfit: minorToNumber(pnl.grossProfitMinor),
        operatingExpenses: minorToNumber(pnl.operatingExpensesMinor),
        netProfit: minorToNumber(pnl.netProfitMinor),
        lines: pnl.lines.map((line) => ({
          accountCode: line.accountCode,
          accountName: line.accountName,
          category: line.category,
          amount: minorToNumber(line.amountMinor),
        })),
      },
      nominalActivityCount: nominalRows.length,
      nominalRows: nominalRows.slice(0, 60),
      coaCount: acctRows.length,
      clearings: clearingRows.map((entry) => ({
        id: entry.id,
        date: entry.entryDate,
        reason: entry.reason,
        fromLabel: entry.fromUnitId ? (unitNameById.get(entry.fromUnitId) ?? 'Division') : 'Shared Shop Till',
        toUnitId: entry.toUnitId,
        toUnitName: unitNameById.get(entry.toUnitId) ?? 'Division',
        amount: minorToNumber(entry.amountMinor),
        reference: entry.notes ?? '',
      })),
      auditEvents: auditRows.map((row) => ({
        id: row.id,
        timestamp: row.createdAt.toISOString(),
        actor: 'System / Counter',
        eventType: row.eventType,
        entity: row.entityType,
        summary: JSON.stringify(row.diffJson ?? {}),
      })),
    };
  });
}
