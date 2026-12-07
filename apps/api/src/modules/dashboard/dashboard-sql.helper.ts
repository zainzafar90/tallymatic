import { and, eq, inArray, notInArray, sql } from 'drizzle-orm';
import {
  computeProfitAndLoss,
  computeTrialBalance,
  type LedgerAccount,
  type ProfitAndLossReport,
  type TrialBalanceReport,
} from '@tallymatic/accounting-core';
import {
  claims,
  invoiceUnitSlices,
  journalEntries,
  journalLines,
  salesInvoices,
  salesOrders,
  type TallymaticTx,
} from '@tallymatic/db';
import { minorToNumber, type AccountCategory } from '@tallymatic/shared';
import { assembleJournalEntries } from '../ledger/accounting-rows.helper.js';
import { maskJournalEntriesForCost } from '../ledger/cost-mask.helper.js';
import {
  deriveProfitAndLossFromTb,
  queryAccrualTrialBalanceSqlTx,
  type SqlTbAccountMeta,
} from '../ledger/ledger-sql-aggregate.helper.js';
import { buildMonthlyCashFlowSeries, type DashboardPeriod } from './dashboard-series.helper.js';

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export interface DashboardCashFlowPoint {
  month: string;
  label: string;
  cashIn: number;
  cashOut: number;
  net: number;
}

export async function queryMonthlyBankCashflowSqlTx(
  tx: TallymaticTx,
  params: { organizationId: string; todayIso: string; monthsCount: number }
): Promise<DashboardCashFlowPoint[]> {
  const count = Math.min(Math.max(params.monthsCount, 3), 24);
  const year = Number(params.todayIso.slice(0, 4));
  const month = Number(params.todayIso.slice(5, 7));
  const keys: string[] = [];

  for (let i = count - 1; i >= 0; i -= 1) {
    const dt = new Date(Date.UTC(year, month - 1 - i, 1));

    keys.push(`${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`);
  }

  const minDate = `${keys[0]}-01`;
  const res = await tx.execute(sql`
    WITH per_entry AS (
      SELECT SUBSTRING(je.entry_date, 1, 7) AS ym,
             SUM(jl.debit_base_minor - jl.credit_base_minor) AS net_delta
      FROM journal_lines jl
      INNER JOIN journal_entries je ON jl.journal_entry_id = je.id
      INNER JOIN accounts a ON jl.account_id = a.id
      WHERE jl.organization_id = ${params.organizationId}
        AND je.organization_id = ${params.organizationId}
        AND a.organization_id = ${params.organizationId}
        AND a.is_bank_or_cash = true
        AND a.status = 'active'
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
    const mIdx = Number(ym.slice(5, 7)) - 1;

    return {
      month: ym,
      label: MONTH_SHORT[mIdx] ?? ym,
      cashIn: minorToNumber(b.cashIn),
      cashOut: minorToNumber(b.cashOut),
      net: minorToNumber(b.cashIn - b.cashOut),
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
  if (!params.hideCost) {
    const [tb, periodTb, cashFlowSeries] = await Promise.all([
      queryAccrualTrialBalanceSqlTx(tx, { organizationId: params.organizationId, acctRows: params.acctRows }),
      params.period === 'all'
        ? Promise.resolve(null)
        : queryAccrualTrialBalanceSqlTx(tx, {
            organizationId: params.organizationId,
            acctRows: params.acctRows,
            fromDate: params.periodRange.fromDate,
            toDate: params.periodRange.toDate,
          }),
      params.canViewBanks
        ? queryMonthlyBankCashflowSqlTx(tx, {
            organizationId: params.organizationId,
            todayIso: params.today,
            monthsCount: params.monthsCount,
          })
        : Promise.resolve([]),
    ]);

    return { tb, periodPnl: deriveProfitAndLossFromTb(periodTb ?? tb), cashFlowSeries };
  }

  const [entryRows, lineRows] = await Promise.all([
    tx.select().from(journalEntries).where(eq(journalEntries.organizationId, params.organizationId)),
    tx.select().from(journalLines).where(eq(journalLines.organizationId, params.organizationId)),
  ]);
  const codeById = new Map(params.acctRows.map((a) => [a.id, a.code]));
  const catalog = new Map<string, LedgerAccount>(
    params.acctRows.map((a) => [a.code, { code: a.code, name: a.name, category: a.category as AccountCategory }])
  );
  const visibleEntries = maskJournalEntriesForCost(assembleJournalEntries(entryRows, lineRows, codeById));
  const excludedIds = new Set(
    entryRows
      .filter((e) => Boolean(e.reversalOfEntryId) || (e.voucherType === 'JN' && /^opening\b/i.test(e.memo ?? '')))
      .map((e) => e.id)
  );
  const tb = computeTrialBalance(visibleEntries, catalog);
  const periodPnl = computeProfitAndLoss(visibleEntries, catalog, params.period === 'all' ? undefined : params.periodRange);
  const activeBankCodes = new Set(params.acctRows.filter((a) => a.isBankOrCash && a.status === 'active').map((a) => a.code));
  const cashFlowSeries = params.canViewBanks
    ? buildMonthlyCashFlowSeries({
        todayIso: params.today,
        monthsCount: params.monthsCount,
        entries: visibleEntries,
        bankAccountCodes: activeBankCodes,
        excludedEntryIds: excludedIds,
      })
    : [];

  return { tb, periodPnl, cashFlowSeries };
}

export async function queryDashboardUnitReceivablesSqlTx(
  tx: TallymaticTx,
  organizationId: string
): Promise<Map<string, bigint>> {
  const rows = await tx
    .select({
      businessUnitId: invoiceUnitSlices.businessUnitId,
      remaining: sql<string>`COALESCE(SUM(${invoiceUnitSlices.remainingAmountMinor}), 0)::text`,
    })
    .from(invoiceUnitSlices)
    .innerJoin(salesInvoices, eq(invoiceUnitSlices.documentId, salesInvoices.id))
    .where(
      and(
        eq(invoiceUnitSlices.organizationId, organizationId),
        eq(invoiceUnitSlices.documentType, 'SI'),
        eq(salesInvoices.organizationId, organizationId),
        eq(salesInvoices.docType, 'SI'),
        inArray(salesInvoices.status, ['approved', 'partially_paid', 'paid'])
      )
    )
    .groupBy(invoiceUnitSlices.businessUnitId);

  return new Map(rows.map((r) => [r.businessUnitId, BigInt(r.remaining)]));
}

export async function queryDashboardCountsSqlTx(tx: TallymaticTx, organizationId: string) {
  const [[orderRow], [claimRow]] = await Promise.all([
    tx
      .select({ cnt: sql<number>`COUNT(*)::int` })
      .from(salesOrders)
      .where(and(eq(salesOrders.organizationId, organizationId), notInArray(salesOrders.status, ['completed', 'cancelled']))),
    tx
      .select({ cnt: sql<number>`COUNT(*)::int` })
      .from(claims)
      .where(and(eq(claims.organizationId, organizationId), notInArray(claims.claimStatus, ['settled', 'rejected']))),
  ]);

  return { openOrdersCount: orderRow?.cnt ?? 0, openClaimsCount: claimRow?.cnt ?? 0 };
}
