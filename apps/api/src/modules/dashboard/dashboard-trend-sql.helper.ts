import { sql } from 'drizzle-orm';
import type { TezAccountTx } from '@tezaccount/db';
import { minorToNumber } from '@tezaccount/shared';
import type { SqlTbAccountMeta } from '../ledger/ledger-sql-aggregate.helper.js';
import {
  buildRecentMonthKeys,
  monthShortLabel,
  type DashboardPnlSeriesPoint,
  type DashboardSalesReturnsPoint,
} from './dashboard-pnl-series.helper.js';

export async function queryMonthlyPnlSeriesSqlTx(
  tx: TezAccountTx,
  params: {
    organizationId: string;
    todayIso: string;
    monthsCount: number;
    acctRows: Array<SqlTbAccountMeta & { status: string }>;
    validSnapshotMonths: ReadonlySet<string>;
    branchId?: string;
  }
): Promise<DashboardPnlSeriesPoint[]> {
  const keys = buildRecentMonthKeys(params.todayIso, params.monthsCount);
  const pnlAccts = params.acctRows.filter((a) => a.category === 'income' || a.category === 'expense');

  if (pnlAccts.length === 0) {
    return keys.map((ym) => ({
      month: ym, label: monthShortLabel(ym), revenue: 0, costOfSales: 0, operatingExpenses: 0, expenses: 0, netProfit: 0,
    }));
  }

  const acctKindById = new Map<string, 'income' | 'cogs' | 'opex'>();

  for (const acct of pnlAccts) {
    let kind: 'income' | 'cogs' | 'opex' = 'opex';

    if (acct.category === 'income') {
      kind = 'income';
    } else if (acct.code.startsWith('51')) {
      kind = 'cogs';
    }

    acctKindById.set(acct.id, kind);
  }

  const snapMonths = keys.filter((ym) => params.validSnapshotMonths.has(ym));
  const liveMonths = keys.filter((ym) => !params.validSnapshotMonths.has(ym));
  const pnlIdList = sql.join(pnlAccts.map((a) => sql`${a.id}::uuid`), sql`, `);
  const branchSql = params.branchId ? sql`AND jl.branch_id = ${params.branchId}::uuid` : sql``;
  const liveDateCond = liveMonths.map((ym) => sql`SUBSTRING(je.entry_date, 1, 7) = ${ym}`);

  const [snapRes, liveRes] = await Promise.all([
    snapMonths.length > 0
      ? tx.execute(sql`
          SELECT s.year_month AS ym, s.account_id,
                 COALESCE(SUM(s.debit_base_minor), 0)::text AS dr,
                 COALESCE(SUM(s.credit_base_minor), 0)::text AS cr
          FROM account_monthly_snapshots s
          WHERE s.organization_id = ${params.organizationId}
            AND s.year_month IN (${sql.join(snapMonths.map((ym) => sql`${ym}`), sql`, `)})
            AND s.account_id IN (${pnlIdList})
          GROUP BY s.year_month, s.account_id
        `)
      : Promise.resolve({ rows: [] }),
    liveMonths.length > 0
      ? tx.execute(sql`
          SELECT SUBSTRING(je.entry_date, 1, 7) AS ym, jl.account_id,
                 COALESCE(SUM(jl.debit_base_minor), 0)::text AS dr,
                 COALESCE(SUM(jl.credit_base_minor), 0)::text AS cr
          FROM journal_lines jl
          INNER JOIN journal_entries je ON jl.journal_entry_id = je.id
          WHERE jl.organization_id = ${params.organizationId}
            AND jl.account_id IN (${pnlIdList})
            ${branchSql}
            AND je.organization_id = ${params.organizationId}
            AND je.status IN ('posted', 'reversed')
            AND je.entry_date >= ${`${liveMonths[0]}-01`}
            AND (${sql.join(liveDateCond, sql` OR `)})
          GROUP BY SUBSTRING(je.entry_date, 1, 7), jl.account_id
        `)
      : Promise.resolve({ rows: [] }),
  ]);

  const totalsByMonth = new Map<string, { rev: bigint; cogs: bigint; opex: bigint }>(
    keys.map((ym) => [ym, { rev: 0n, cogs: 0n, opex: 0n }])
  );

  for (const row of [...snapRes.rows, ...liveRes.rows] as Array<{ ym: string; account_id: string; dr: string; cr: string }>) {
    const bucket = totalsByMonth.get(row.ym);
    const kind = acctKindById.get(row.account_id);

    if (!bucket || !kind) {
      continue;
    }

    const dr = BigInt(row.dr);
    const cr = BigInt(row.cr);

    if (kind === 'income') {
      bucket.rev += cr - dr;
    } else if (kind === 'cogs') {
      bucket.cogs += dr - cr;
    } else {
      bucket.opex += dr - cr;
    }
  }

  return keys.map((ym) => {
    const b = totalsByMonth.get(ym) ?? { rev: 0n, cogs: 0n, opex: 0n };
    const expensesMinor = b.cogs + b.opex;

    return {
      month: ym, label: monthShortLabel(ym),
      revenue: minorToNumber(b.rev),
      costOfSales: minorToNumber(b.cogs),
      operatingExpenses: minorToNumber(b.opex),
      expenses: minorToNumber(expensesMinor),
      netProfit: minorToNumber(b.rev - expensesMinor),
    };
  });
}

export async function queryMonthlySalesReturnsSqlTx(
  tx: TezAccountTx,
  params: { organizationId: string; todayIso: string; monthsCount: number; branchId?: string }
): Promise<DashboardSalesReturnsPoint[]> {
  const keys = buildRecentMonthKeys(params.todayIso, params.monthsCount);
  const minDate = `${keys[0]}-01`;
  const branchSql = params.branchId ? sql`AND branch_id = ${params.branchId}::uuid` : sql``;

  const res = await tx.execute(sql`
    SELECT SUBSTRING(invoice_date, 1, 7) AS ym,
           COALESCE(SUM(total_minor) FILTER (WHERE doc_type = 'SI'), 0)::text AS gross_sales,
           COALESCE(SUM(total_minor) FILTER (WHERE doc_type = 'SC'), 0)::text AS returns_amt,
           COUNT(*) FILTER (WHERE doc_type = 'SI')::int AS inv_cnt,
           COUNT(*) FILTER (WHERE doc_type = 'SC')::int AS ret_cnt
    FROM sales_invoices
    WHERE organization_id = ${params.organizationId}
      AND invoice_date >= ${minDate}
      ${branchSql}
      AND status IN ('approved', 'partially_paid', 'paid')
    GROUP BY SUBSTRING(invoice_date, 1, 7)
  `);

  const byMonth = new Map<string, { gross: bigint; ret: bigint; invCnt: number; retCnt: number }>();

  for (const r of res.rows as Array<{ ym: string; gross_sales: string; returns_amt: string; inv_cnt: number; ret_cnt: number }>) {
    byMonth.set(r.ym, { gross: BigInt(r.gross_sales), ret: BigInt(r.returns_amt), invCnt: r.inv_cnt, retCnt: r.ret_cnt });
  }

  return keys.map((ym) => {
    const b = byMonth.get(ym) ?? { gross: 0n, ret: 0n, invCnt: 0, retCnt: 0 };

    return {
      month: ym, label: monthShortLabel(ym),
      grossSales: minorToNumber(b.gross),
      returns: minorToNumber(b.ret),
      netSales: minorToNumber(b.gross - b.ret),
      invoiceCount: b.invCnt,
      returnCount: b.retCnt,
    };
  });
}
