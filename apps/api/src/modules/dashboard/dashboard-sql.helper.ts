import { and, eq, inArray, notInArray, sql } from 'drizzle-orm';
import {
  computeProfitAndLoss, computeTrialBalance, type LedgerAccount,
  type ProfitAndLossReport, type TrialBalanceReport,
} from '@tezaccount/accounting-core';
import {
  claims, invoiceUnitSlices, journalEntries, journalLines,
  salesInvoices, salesOrders, type TezAccountTx,
} from '@tezaccount/db';
import { minorToNumber, type AccountCategory } from '@tezaccount/shared';
import { assembleJournalEntries } from '../ledger/accounting-rows.helper.js';
import { maskJournalEntriesForCost } from '../ledger/cost-mask.helper.js';
import { queryHybridAccountTotalsTx } from '../ledger/ledger-month-snapshots.helper.js';
import {
  buildTrialBalanceFromTotals,
  deriveProfitAndLossFromTb,
  type SqlTbAccountMeta,
} from '../ledger/ledger-sql-aggregate.helper.js';
import {
  buildMonthlyPnlSeries,
  buildRecentMonthKeys,
  monthShortLabel,
  type DashboardPnlSeriesPoint,
} from './dashboard-pnl-series.helper.js';
import { buildMonthlyCashFlowSeries, type DashboardPeriod } from './dashboard-series.helper.js';
import { queryMonthlyPnlSeriesSqlTx } from './dashboard-trend-sql.helper.js';

export interface DashboardCashFlowPoint {
  month: string;
  label: string;
  cashIn: number;
  cashOut: number;
  net: number;
}

export async function queryMonthlyBankCashflowSqlTx(
  tx: TezAccountTx,
  params: { organizationId: string; todayIso: string; monthsCount: number; activeBankIds: string[]; branchId?: string }
): Promise<DashboardCashFlowPoint[]> {
  const keys = buildRecentMonthKeys(params.todayIso, params.monthsCount);

  if (params.activeBankIds.length === 0) {
    return keys.map((ym) => ({ month: ym, label: monthShortLabel(ym), cashIn: 0, cashOut: 0, net: 0 }));
  }

  const minDate = `${keys[0]}-01`;
  const idList = sql.join(params.activeBankIds.map((id) => sql`${id}::uuid`), sql`, `);
  const branchSql = params.branchId ? sql`AND jl.branch_id = ${params.branchId}::uuid` : sql``;
  const res = await tx.execute(sql`
    WITH per_entry AS (
      SELECT SUBSTRING(je.entry_date, 1, 7) AS ym,
             SUM(jl.debit_base_minor - jl.credit_base_minor) AS net_delta
      FROM journal_lines jl
      INNER JOIN journal_entries je ON jl.journal_entry_id = je.id
      WHERE jl.organization_id = ${params.organizationId}
        AND jl.account_id IN (${idList})
        ${branchSql}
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
      month: ym, label: monthShortLabel(ym),
      cashIn: minorToNumber(b.cashIn), cashOut: minorToNumber(b.cashOut), net: minorToNumber(b.cashIn - b.cashOut),
    };
  });
}

export async function loadDashboardLedgerTx(
  tx: TezAccountTx,
  params: {
    organizationId: string;
    acctRows: Array<SqlTbAccountMeta & { status: string }>;
    today: string;
    period: DashboardPeriod;
    periodRange: { fromDate?: string; toDate?: string };
    monthsCount: number;
    hideCost: boolean;
    canViewBanks: boolean;
    branchId?: string;
    staleMonthsOut?: Set<string>;
  }
): Promise<{
  tb: TrialBalanceReport;
  periodPnl: ProfitAndLossReport;
  cashFlowSeries: DashboardCashFlowPoint[];
  pnlSeries: DashboardPnlSeriesPoint[];
}> {
  const activeBankIds = params.acctRows.filter((a) => a.isBankOrCash && a.status === 'active').map((a) => a.id);

  if (!params.hideCost) {
    const hasRange = params.period !== 'all' && Boolean(params.periodRange.fromDate || params.periodRange.toDate);
    const [allHybrid, periodHybrid, cashFlowSeries] = await Promise.all([
      queryHybridAccountTotalsTx(tx, { organizationId: params.organizationId, branchId: params.branchId }),
      hasRange
        ? queryHybridAccountTotalsTx(tx, {
            organizationId: params.organizationId,
            fromDate: params.periodRange.fromDate,
            toDate: params.periodRange.toDate,
            branchId: params.branchId,
          })
        : Promise.resolve(null),
      params.canViewBanks
        ? queryMonthlyBankCashflowSqlTx(tx, { organizationId: params.organizationId, todayIso: params.today, monthsCount: params.monthsCount, activeBankIds, branchId: params.branchId })
        : Promise.resolve([]),
    ]);

    if (params.staleMonthsOut) {
      for (const ym of allHybrid.staleMonths) {
        params.staleMonthsOut.add(ym);
      }

      for (const ym of periodHybrid?.staleMonths ?? []) {
        params.staleMonthsOut.add(ym);
      }
    }

    const pnlSeries = await queryMonthlyPnlSeriesSqlTx(tx, {
      organizationId: params.organizationId,
      todayIso: params.today,
      monthsCount: params.monthsCount,
      acctRows: params.acctRows,
      validSnapshotMonths: new Set(allHybrid.usedSnapshotMonths),
      branchId: params.branchId,
    });

    const tb = buildTrialBalanceFromTotals(params.acctRows, allHybrid.totalsByAcctId);
    const periodTb = periodHybrid ? buildTrialBalanceFromTotals(params.acctRows, periodHybrid.totalsByAcctId) : tb;

    return { tb, periodPnl: deriveProfitAndLossFromTb(periodTb), cashFlowSeries, pnlSeries };
  }

  const [entryRows, lineRows] = await Promise.all([
    tx.select().from(journalEntries).where(eq(journalEntries.organizationId, params.organizationId)),
    tx.select().from(journalLines).where(and(
      eq(journalLines.organizationId, params.organizationId),
      params.branchId ? eq(journalLines.branchId, params.branchId) : undefined
    )),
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
  const incomeCodes = new Set(params.acctRows.filter((a) => a.category === 'income').map((a) => a.code));
  const cogsCodes = new Set(params.acctRows.filter((a) => a.category === 'expense' && a.code.startsWith('51')).map((a) => a.code));
  const opexCodes = new Set(params.acctRows.filter((a) => a.category === 'expense' && !a.code.startsWith('51')).map((a) => a.code));
  const pnlSeries = buildMonthlyPnlSeries({
    todayIso: params.today,
    monthsCount: params.monthsCount,
    entries: visibleEntries,
    incomeCodes,
    cogsCodes,
    opexCodes,
    hideCost: true,
  });

  return { tb, periodPnl, cashFlowSeries, pnlSeries };
}

export async function queryDashboardUnitReceivablesSqlTx(tx: TezAccountTx, organizationId: string): Promise<Map<string, bigint>> {
  const rows = await tx
    .select({ businessUnitId: invoiceUnitSlices.businessUnitId, remaining: sql<string>`COALESCE(SUM(${invoiceUnitSlices.remainingAmountMinor}), 0)::text` })
    .from(invoiceUnitSlices)
    .innerJoin(salesInvoices, eq(invoiceUnitSlices.documentId, salesInvoices.id))
    .where(and(eq(invoiceUnitSlices.organizationId, organizationId), eq(invoiceUnitSlices.documentType, 'SI'), eq(salesInvoices.organizationId, organizationId), eq(salesInvoices.docType, 'SI'), inArray(salesInvoices.status, ['approved', 'partially_paid', 'paid'])))
    .groupBy(invoiceUnitSlices.businessUnitId);

  return new Map(rows.map((r) => [r.businessUnitId, BigInt(r.remaining)]));
}

export async function queryDashboardCountsSqlTx(tx: TezAccountTx, organizationId: string, branchId?: string) {
  const [[orderRow], [claimRow]] = await Promise.all([
    tx.select({ cnt: sql<number>`COUNT(*)::int` }).from(salesOrders).where(and(eq(salesOrders.organizationId, organizationId), notInArray(salesOrders.status, ['completed', 'cancelled', 'rejected', 'review_rejected', 'customer_declined', 'pending_approval']), branchId ? eq(salesOrders.branchId, branchId) : undefined)),
    tx.select({ cnt: sql<number>`COUNT(*)::int` }).from(claims).where(and(eq(claims.organizationId, organizationId), notInArray(claims.claimStatus, ['settled', 'rejected']))),
  ]);

  return { openOrdersCount: orderRow?.cnt ?? 0, openClaimsCount: claimRow?.cnt ?? 0 };
}
