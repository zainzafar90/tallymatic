import { and, eq, inArray, notInArray, sql } from 'drizzle-orm';
import {
  computeProfitAndLoss, computeTrialBalance, type LedgerAccount,
  type ProfitAndLossReport, type TrialBalanceReport, type TrialBalanceRow,
} from '@tallymatic/accounting-core';
import {
  claims, invoiceUnitSlices, journalEntries, journalLines,
  salesInvoices, salesOrders, type TallymaticTx,
} from '@tallymatic/db';
import { minorToNumber, type AccountCategory } from '@tallymatic/shared';
import { assembleJournalEntries } from '../ledger/accounting-rows.helper.js';
import { maskJournalEntriesForCost } from '../ledger/cost-mask.helper.js';
import { deriveProfitAndLossFromTb, type SqlTbAccountMeta } from '../ledger/ledger-sql-aggregate.helper.js';
import { buildMonthlyCashFlowSeries, type DashboardPeriod } from './dashboard-series.helper.js';

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export interface DashboardCashFlowPoint {
  month: string;
  label: string;
  cashIn: number;
  cashOut: number;
  net: number;
}

function buildTbFromMap(
  acctRows: SqlTbAccountMeta[],
  totalsByAcctId: Map<string, { dr: bigint; cr: bigint }>
): TrialBalanceReport {
  const byCode = new Map<string, { dr: bigint; cr: bigint; name: string; category: AccountCategory }>();

  for (const acct of acctRows) {
    const t = totalsByAcctId.get(acct.id);

    if (t) {
      byCode.set(acct.code, { dr: t.dr, cr: t.cr, name: acct.name, category: acct.category as AccountCategory });
    }
  }

  let totalGrossDebitMinor = 0n;
  let totalGrossCreditMinor = 0n;
  let totalClosingDebitMinor = 0n;
  let totalClosingCreditMinor = 0n;
  const rows: TrialBalanceRow[] = [];

  for (const [code, item] of [...byCode.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const net = item.dr - item.cr;
    const netDebitMinor = net > 0n ? net : 0n;
    const netCreditMinor = net < 0n ? -net : 0n;

    totalGrossDebitMinor += item.dr;
    totalGrossCreditMinor += item.cr;
    totalClosingDebitMinor += netDebitMinor;
    totalClosingCreditMinor += netCreditMinor;
    rows.push({
      accountCode: code, accountName: item.name, category: item.category,
      grossDebitMinor: item.dr, grossCreditMinor: item.cr, netDebitMinor, netCreditMinor,
    });
  }

  return {
    basis: 'accrual', rows, totalGrossDebitMinor, totalGrossCreditMinor, totalClosingDebitMinor, totalClosingCreditMinor,
    isBalanced: totalGrossDebitMinor === totalGrossCreditMinor && totalClosingDebitMinor === totalClosingCreditMinor,
  };
}

export async function queryMonthlyBankCashflowSqlTx(
  tx: TallymaticTx,
  params: { organizationId: string; todayIso: string; monthsCount: number; activeBankIds: string[] }
): Promise<DashboardCashFlowPoint[]> {
  const count = Math.min(Math.max(params.monthsCount, 3), 24);
  const year = Number(params.todayIso.slice(0, 4));
  const month = Number(params.todayIso.slice(5, 7));
  const keys: string[] = [];

  for (let i = count - 1; i >= 0; i -= 1) {
    const dt = new Date(Date.UTC(year, month - 1 - i, 1));

    keys.push(`${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`);
  }

  if (params.activeBankIds.length === 0) {
    return keys.map((ym) => ({ month: ym, label: MONTH_SHORT[Number(ym.slice(5, 7)) - 1] ?? ym, cashIn: 0, cashOut: 0, net: 0 }));
  }

  const minDate = `${keys[0]}-01`;
  const idList = sql.join(params.activeBankIds.map((id) => sql`${id}::uuid`), sql`, `);
  const res = await tx.execute(sql`
    WITH per_entry AS (
      SELECT SUBSTRING(je.entry_date, 1, 7) AS ym,
             SUM(jl.debit_base_minor - jl.credit_base_minor) AS net_delta
      FROM journal_lines jl
      INNER JOIN journal_entries je ON jl.journal_entry_id = je.id
      WHERE jl.organization_id = ${params.organizationId}
        AND jl.account_id IN (${idList})
        AND je.organization_id = ${params.organizationId}
        AND je.status = 'posted'
        AND je.reversal_of_entry_id IS NULL
        AND NOT (je.voucher_type = 'JN' AND LOWER(COALESCE(je.memo, '')) ~ '^opening([^a-z0-9_]|$)')
        AND je.entry_date >= ${minDate}
      GROUP BY je.id, SUBSTRING(je.entry_date, 1, 7)
    )
    SELECT ym,
           COALESCE(SUM(CASE WHEN net_delta > 0 THEN net_delta ELSE 0 END), 0)::text AS cash_in,
           COALESCE(SUM(CASE WHEN net_delta < 0 THEN -net_delta ELSE 0 END), 0)::text AS cash_out
    FROM per_entry
    GROUP BY ym
  `);

  const map = new Map<string, { cashIn: bigint; cashOut: bigint }>();

  for (const r of res.rows as Array<{ ym: string; cash_in: string; cash_out: string }>) {
    map.set(r.ym, { cashIn: BigInt(r.cash_in), cashOut: BigInt(r.cash_out) });
  }

  return keys.map((ym) => {
    const b = map.get(ym) ?? { cashIn: 0n, cashOut: 0n };

    return {
      month: ym, label: MONTH_SHORT[Number(ym.slice(5, 7)) - 1] ?? ym,
      cashIn: minorToNumber(b.cashIn), cashOut: minorToNumber(b.cashOut), net: minorToNumber(b.cashIn - b.cashOut),
    };
  });
}

export async function loadDashboardLedgerTx(
  tx: TallymaticTx,
  params: {
    organizationId: string;
    acctRows: Array<SqlTbAccountMeta & { status: string }>;
    today: string;
    period: DashboardPeriod;
    periodRange: { fromDate?: string; toDate?: string };
    monthsCount: number;
    hideCost: boolean;
    canViewBanks: boolean;
  }
): Promise<{ tb: TrialBalanceReport; periodPnl: ProfitAndLossReport; cashFlowSeries: DashboardCashFlowPoint[] }> {
  const activeBankIds = params.acctRows.filter((a) => a.isBankOrCash && a.status === 'active').map((a) => a.id);

  if (!params.hideCost) {
    const hasRange = params.period !== 'all' && Boolean(params.periodRange.fromDate || params.periodRange.toDate);
    const pFrom = params.periodRange.fromDate ?? '0000-01-01';
    const pTo = params.periodRange.toDate ?? '9999-12-31';

    /* Single pass computes both all-time TB and period P&L */
    const [tbRes, cashFlowSeries] = await Promise.all([
      tx.execute(sql`
        SELECT jl.account_id,
               COALESCE(SUM(jl.debit_base_minor), 0)::text AS dr,
               COALESCE(SUM(jl.credit_base_minor), 0)::text AS cr,
               COALESCE(SUM(jl.debit_base_minor) FILTER (WHERE je.entry_date >= ${pFrom} AND je.entry_date <= ${pTo}), 0)::text AS p_dr,
               COALESCE(SUM(jl.credit_base_minor) FILTER (WHERE je.entry_date >= ${pFrom} AND je.entry_date <= ${pTo}), 0)::text AS p_cr,
               COUNT(*) FILTER (WHERE je.entry_date >= ${pFrom} AND je.entry_date <= ${pTo})::int AS p_cnt
        FROM journal_lines jl
        INNER JOIN journal_entries je ON jl.journal_entry_id = je.id
        WHERE jl.organization_id = ${params.organizationId}
          AND je.organization_id = ${params.organizationId}
          AND je.status IN ('posted', 'reversed')
        GROUP BY jl.account_id
      `),
      params.canViewBanks
        ? queryMonthlyBankCashflowSqlTx(tx, { organizationId: params.organizationId, todayIso: params.today, monthsCount: params.monthsCount, activeBankIds })
        : Promise.resolve([]),
    ]);

    const allMap = new Map<string, { dr: bigint; cr: bigint }>();
    const periodMap = new Map<string, { dr: bigint; cr: bigint }>();

    for (const r of tbRes.rows as Array<{ account_id: string; dr: string; cr: string; p_dr: string; p_cr: string; p_cnt: number }>) {
      allMap.set(r.account_id, { dr: BigInt(r.dr), cr: BigInt(r.cr) });

      if (hasRange && r.p_cnt > 0) {
        periodMap.set(r.account_id, { dr: BigInt(r.p_dr), cr: BigInt(r.p_cr) });
      }
    }

    const tb = buildTbFromMap(params.acctRows, allMap);
    const periodTb = hasRange ? buildTbFromMap(params.acctRows, periodMap) : tb;

    return { tb, periodPnl: deriveProfitAndLossFromTb(periodTb), cashFlowSeries };
  }

  const [entryRows, lineRows] = await Promise.all([
    tx.select().from(journalEntries).where(eq(journalEntries.organizationId, params.organizationId)),
    tx.select().from(journalLines).where(eq(journalLines.organizationId, params.organizationId)),
  ]);
  const codeById = new Map(params.acctRows.map((a) => [a.id, a.code]));
  const catalog = new Map<string, LedgerAccount>(params.acctRows.map((a) => [a.code, { code: a.code, name: a.name, category: a.category as AccountCategory }]));
  const visibleEntries = maskJournalEntriesForCost(assembleJournalEntries(entryRows, lineRows, codeById));
  const excludedIds = new Set(entryRows.filter((e) => Boolean(e.reversalOfEntryId) || (e.voucherType === 'JN' && /^opening\b/i.test(e.memo ?? ''))).map((e) => e.id));
  const tb = computeTrialBalance(visibleEntries, catalog);
  const periodPnl = computeProfitAndLoss(visibleEntries, catalog, params.period === 'all' ? undefined : params.periodRange);
  const activeBankCodes = new Set(params.acctRows.filter((a) => a.isBankOrCash && a.status === 'active').map((a) => a.code));
  const cashFlowSeries = params.canViewBanks
    ? buildMonthlyCashFlowSeries({ todayIso: params.today, monthsCount: params.monthsCount, entries: visibleEntries, bankAccountCodes: activeBankCodes, excludedEntryIds: excludedIds })
    : [];

  return { tb, periodPnl, cashFlowSeries };
}

export async function queryDashboardUnitReceivablesSqlTx(tx: TallymaticTx, organizationId: string): Promise<Map<string, bigint>> {
  const rows = await tx
    .select({ businessUnitId: invoiceUnitSlices.businessUnitId, remaining: sql<string>`COALESCE(SUM(${invoiceUnitSlices.remainingAmountMinor}), 0)::text` })
    .from(invoiceUnitSlices)
    .innerJoin(salesInvoices, eq(invoiceUnitSlices.documentId, salesInvoices.id))
    .where(and(eq(invoiceUnitSlices.organizationId, organizationId), eq(invoiceUnitSlices.documentType, 'SI'), eq(salesInvoices.organizationId, organizationId), eq(salesInvoices.docType, 'SI'), inArray(salesInvoices.status, ['approved', 'partially_paid', 'paid'])))
    .groupBy(invoiceUnitSlices.businessUnitId);

  return new Map(rows.map((r) => [r.businessUnitId, BigInt(r.remaining)]));
}

export async function queryDashboardCountsSqlTx(tx: TallymaticTx, organizationId: string) {
  const [[orderRow], [claimRow]] = await Promise.all([
    tx.select({ cnt: sql<number>`COUNT(*)::int` }).from(salesOrders).where(and(eq(salesOrders.organizationId, organizationId), notInArray(salesOrders.status, ['completed', 'cancelled']))),
    tx.select({ cnt: sql<number>`COUNT(*)::int` }).from(claims).where(and(eq(claims.organizationId, organizationId), notInArray(claims.claimStatus, ['settled', 'rejected']))),
  ]);

  return { openOrdersCount: orderRow?.cnt ?? 0, openClaimsCount: claimRow?.cnt ?? 0 };
}
