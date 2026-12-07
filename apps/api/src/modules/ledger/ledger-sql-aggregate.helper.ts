import { and, asc, desc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import type { ProfitAndLossReport, TrialBalanceReport, TrialBalanceRow } from '@tallymatic/accounting-core';
import { accounts, journalEntries, journalLines, type TallymaticTx } from '@tallymatic/db';
import { minorToNumber, type AccountCategory, type MinorUnits } from '@tallymatic/shared';

export interface SqlTbAccountMeta {
  id: string;
  code: string;
  name: string;
  category: string;
  isBankOrCash: boolean;
}

export async function queryAccrualTrialBalanceSqlTx(
  tx: TallymaticTx,
  params: {
    organizationId: string;
    acctRows: SqlTbAccountMeta[];
    fromDate?: string;
    toDate?: string;
    businessUnitId?: string;
    projectId?: string;
    excludeBankAccounts?: boolean;
  }
): Promise<TrialBalanceReport> {
  const filters = [
    eq(journalLines.organizationId, params.organizationId),
    eq(journalEntries.organizationId, params.organizationId),
    inArray(journalEntries.status, ['posted', 'reversed']),
  ];

  if (params.fromDate) {
    filters.push(gte(journalEntries.entryDate, params.fromDate));
  }

  if (params.toDate) {
    filters.push(lte(journalEntries.entryDate, params.toDate));
  }

  if (params.businessUnitId) {
    filters.push(eq(journalLines.businessUnitId, params.businessUnitId));
  }

  if (params.projectId) {
    filters.push(eq(journalLines.projectId, params.projectId));
  }

  const aggRows = await tx
    .select({
      accountId: journalLines.accountId,
      dr: sql<string>`COALESCE(SUM(${journalLines.debitBaseMinor}), 0)::text`,
      cr: sql<string>`COALESCE(SUM(${journalLines.creditBaseMinor}), 0)::text`,
    })
    .from(journalLines)
    .innerJoin(journalEntries, eq(journalLines.journalEntryId, journalEntries.id))
    .where(and(...filters))
    .groupBy(journalLines.accountId);

  const acctById = new Map(params.acctRows.map((a) => [a.id, a]));
  const totalsByCode = new Map<string, { dr: MinorUnits; cr: MinorUnits; name: string; category: AccountCategory }>();

  for (const row of aggRows) {
    const acct = acctById.get(row.accountId);

    if (!acct || (params.excludeBankAccounts && acct.isBankOrCash)) {
      continue;
    }

    const dr = BigInt(row.dr);
    const cr = BigInt(row.cr);

    totalsByCode.set(acct.code, { dr, cr, name: acct.name, category: acct.category as AccountCategory });
  }

  let totalGrossDebitMinor = 0n;
  let totalGrossCreditMinor = 0n;
  let totalClosingDebitMinor = 0n;
  let totalClosingCreditMinor = 0n;
  const rows: TrialBalanceRow[] = [];

  for (const [code, item] of [...totalsByCode.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const net = item.dr - item.cr;
    const netDebitMinor = net > 0n ? net : 0n;
    const netCreditMinor = net < 0n ? -net : 0n;

    totalGrossDebitMinor += item.dr;
    totalGrossCreditMinor += item.cr;
    totalClosingDebitMinor += netDebitMinor;
    totalClosingCreditMinor += netCreditMinor;
    rows.push({
      accountCode: code,
      accountName: item.name,
      category: item.category,
      grossDebitMinor: item.dr,
      grossCreditMinor: item.cr,
      netDebitMinor,
      netCreditMinor,
    });
  }

  return {
    basis: 'accrual',
    rows,
    totalGrossDebitMinor,
    totalGrossCreditMinor,
    totalClosingDebitMinor,
    totalClosingCreditMinor,
    isBalanced: totalGrossDebitMinor === totalGrossCreditMinor && totalClosingDebitMinor === totalClosingCreditMinor,
  };
}

export function deriveProfitAndLossFromTb(tb: TrialBalanceReport, businessUnitId?: string): ProfitAndLossReport {
  let revenueMinor = 0n;
  let costOfSalesMinor = 0n;
  let operatingExpensesMinor = 0n;
  const lines: ProfitAndLossReport['lines'] = [];

  for (const row of tb.rows) {
    if (row.category === 'income') {
      const amount = row.netCreditMinor - row.netDebitMinor;

      revenueMinor += amount;
      lines.push({ accountCode: row.accountCode, accountName: row.accountName, category: 'income', amountMinor: amount });
    } else if (row.category === 'expense') {
      const amount = row.netDebitMinor - row.netCreditMinor;

      if (row.accountCode.startsWith('51')) {
        costOfSalesMinor += amount;
      } else {
        operatingExpensesMinor += amount;
      }

      lines.push({ accountCode: row.accountCode, accountName: row.accountName, category: 'expense', amountMinor: amount });
    }
  }

  return {
    basis: tb.basis,
    businessUnitId,
    revenueMinor,
    costOfSalesMinor,
    grossProfitMinor: revenueMinor - costOfSalesMinor,
    operatingExpensesMinor,
    netProfitMinor: revenueMinor - costOfSalesMinor - operatingExpensesMinor,
    lines,
  };
}

export async function queryNominalActivitySqlTx(
  tx: TallymaticTx,
  params: {
    organizationId: string;
    businessUnitId?: string;
    fromDate?: string;
    toDate?: string;
    excludeBankAccounts?: boolean;
    unitNameById: Map<string, string>;
    limit?: number;
  }
) {
  const filters = [
    eq(journalLines.organizationId, params.organizationId),
    eq(journalEntries.organizationId, params.organizationId),
    eq(accounts.organizationId, params.organizationId),
    inArray(journalEntries.status, ['posted', 'reversed']),
  ];

  if (params.businessUnitId) {
    filters.push(eq(journalLines.businessUnitId, params.businessUnitId));
  }

  if (params.fromDate) {
    filters.push(gte(journalEntries.entryDate, params.fromDate));
  }

  if (params.toDate) {
    filters.push(lte(journalEntries.entryDate, params.toDate));
  }

  if (params.excludeBankAccounts) {
    filters.push(eq(accounts.isBankOrCash, false));
  }

  const [[countRow], rawRows] = await Promise.all([
    tx
      .select({ cnt: sql<number>`COUNT(*)::int` })
      .from(journalLines)
      .innerJoin(journalEntries, eq(journalLines.journalEntryId, journalEntries.id))
      .innerJoin(accounts, eq(journalLines.accountId, accounts.id))
      .where(and(...filters)),
    tx
      .select({
        entryId: journalEntries.id, voucherType: journalEntries.voucherType, voucherNo: journalEntries.voucherNo,
        date: journalEntries.entryDate, reference: journalEntries.reference, memo: journalEntries.memo,
        accountCode: accounts.code, accountName: accounts.name, businessUnitId: journalLines.businessUnitId,
        description: journalLines.description, debit: journalLines.debitBaseMinor, credit: journalLines.creditBaseMinor,
      })
      .from(journalLines)
      .innerJoin(journalEntries, eq(journalLines.journalEntryId, journalEntries.id))
      .innerJoin(accounts, eq(journalLines.accountId, accounts.id))
      .where(and(...filters))
      .orderBy(desc(journalEntries.createdAt), asc(journalLines.lineNo))
      .limit(params.limit ?? 60),
  ]);

  return {
    totalCount: countRow?.cnt ?? 0,
    rows: rawRows.map((r) => ({
      entryId: r.entryId, voucherType: r.voucherType, voucherNo: r.voucherNo,
      date: r.date, reference: r.reference ?? '', accountCode: r.accountCode, accountName: r.accountName,
      businessUnitName: r.businessUnitId ? (params.unitNameById.get(r.businessUnitId) ?? 'Shared') : 'Shared',
      description: r.description ?? r.memo ?? '', debit: minorToNumber(r.debit), credit: minorToNumber(r.credit),
    })),
  };
}
