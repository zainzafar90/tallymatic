import { and, asc, desc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import type { ProfitAndLossReport, TrialBalanceReport, TrialBalanceRow } from '@tallymatic/accounting-core';
import { accounts, journalEntries, journalLines, type TallymaticTx } from '@tallymatic/db';
import { minorToNumber, type AccountCategory, type MinorUnits } from '@tallymatic/shared';
import { queryHybridAccountTotalsTx } from './ledger-month-snapshots.helper.js';

export interface SqlTbAccountMeta {
  id: string;
  code: string;
  name: string;
  category: string;
  isBankOrCash: boolean;
}

export function buildTrialBalanceFromTotals(
  acctRows: SqlTbAccountMeta[],
  totalsByAcctId: ReadonlyMap<string, { dr: bigint; cr: bigint }>,
  excludeBankAccounts = false
): TrialBalanceReport {
  const totalsByCode = new Map<string, { dr: MinorUnits; cr: MinorUnits; name: string; category: AccountCategory }>();

  for (const acct of acctRows) {
    if (excludeBankAccounts && acct.isBankOrCash) {
      continue;
    }

    const t = totalsByAcctId.get(acct.id);

    if (t) {
      totalsByCode.set(acct.code, { dr: t.dr, cr: t.cr, name: acct.name, category: acct.category as AccountCategory });
    }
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

export async function queryAccrualTrialBalanceSqlTx(
  tx: TallymaticTx,
  params: {
    organizationId: string;
    acctRows: SqlTbAccountMeta[];
    fromDate?: string;
    toDate?: string;
    businessUnitId?: string;
    branchId?: string;
    projectId?: string;
    excludeBankAccounts?: boolean;
    staleMonthsOut?: Set<string>;
  }
): Promise<TrialBalanceReport> {
  const hybrid = await queryHybridAccountTotalsTx(tx, {
    organizationId: params.organizationId,
    fromDate: params.fromDate,
    toDate: params.toDate,
    businessUnitId: params.businessUnitId,
    branchId: params.branchId,
    projectId: params.projectId,
  });

  if (params.staleMonthsOut) {
    for (const ym of hybrid.staleMonths) {
      params.staleMonthsOut.add(ym);
    }
  }

  return buildTrialBalanceFromTotals(params.acctRows, hybrid.totalsByAcctId, Boolean(params.excludeBankAccounts));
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
    offset?: number;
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
      .orderBy(desc(journalEntries.createdAt), desc(journalEntries.id), asc(journalLines.lineNo))
      .limit(params.limit ?? 60)
      .offset(params.offset ?? 0),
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
