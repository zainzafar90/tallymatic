import { and, eq, ne, sql } from 'drizzle-orm';
import { addDaysIso } from '@tezaccount/accounting-core';
import { receiptUnitAllocations, salesReceipts, type TezAccountTx } from '@tezaccount/db';
import { minorToNumber } from '@tezaccount/shared';
import { computeDivisionCashCollectedMap } from '../tranches/division-cash.helper.js';

export interface DashboardAgingResult {
  buckets: { current: number; d1To30: number; d31To60: number; d61To90: number; d90Plus: number; total: number };
  chart: Array<{ key: string; label: string; count: number; amount: number }>;
  topParties: Array<{ partyId: string; name: string; openCount: number; balanceDue: number }>;
  topDocs: Array<{ docNumber: string; partyName: string; dueDate: string; balanceDue: number }>;
}

const ZERO_BUCKETS = { current: 0, d1To30: 0, d31To60: 0, d61To90: 0, d90Plus: 0, total: 0 };

export async function queryDashboardStockSqlTx(tx: TezAccountTx, organizationId: string, today: string, branchId?: string) {
  const branchSql = branchId ? sql`AND w.branch_id = ${branchId}::uuid` : sql``;
  const cutoff30 = addDaysIso(today, 30);
  const [valAndHealthRes, riskRes] = await Promise.all([
    tx.execute(sql`
      WITH sellable AS (
        SELECT l.product_id,
               SUM(l.qty_remaining_base) AS qty,
               SUM(COALESCE(l.remaining_cost_minor, ROUND(l.qty_remaining_base * (l.unit_cost_minor + l.landed_cost_per_unit_minor))::bigint)) AS val_minor
        FROM inventory_cost_layers l
        INNER JOIN warehouses w ON w.id = l.warehouse_id
        WHERE l.organization_id = ${organizationId}
          AND w.organization_id = ${organizationId}
          AND l.qty_remaining_base > 0
          AND w.warehouse_type <> 'quarantine_claim'
          ${branchSql}
        GROUP BY l.product_id
      )
      SELECT
        COALESCE((SELECT SUM(val_minor) FROM sellable), 0)::text AS stock_val_minor,
        COUNT(*) FILTER (WHERE COALESCE(s.qty, 0) > p.low_stock_threshold)::int AS in_stock,
        COUNT(*) FILTER (WHERE COALESCE(s.qty, 0) > 0 AND COALESCE(s.qty, 0) <= p.low_stock_threshold)::int AS low_stock,
        COUNT(*) FILTER (WHERE COALESCE(s.qty, 0) = 0)::int AS out_of_stock,
        COUNT(*) FILTER (WHERE COALESCE(s.qty, 0) < 0)::int AS oversold,
        COUNT(*)::int AS total_skus
      FROM products p
      LEFT JOIN sellable s ON s.product_id = p.id
      WHERE p.organization_id = ${organizationId}
        AND p.product_type = 'stock'
    `),
    tx.execute(sql`
      SELECT COUNT(*)::int AS cnt
      FROM stock_lots l
      INNER JOIN warehouses w ON w.id = l.warehouse_id
      WHERE l.organization_id = ${organizationId}
        AND w.organization_id = ${organizationId}
        AND l.qty_remaining_base > 0
        AND w.warehouse_type <> 'quarantine_claim'
        ${branchSql}
        AND (
          (l.supplier_warranty_until IS NOT NULL AND l.supplier_warranty_until <= ${cutoff30})
          OR (l.shelf_expiry_date IS NOT NULL AND l.shelf_expiry_date <= ${cutoff30})
        )
    `),
  ]);

  const row = valAndHealthRes.rows[0] as
    | { stock_val_minor: string; in_stock: number; low_stock: number; out_of_stock: number; oversold: number; total_skus: number }
    | undefined;
  const riskRow = riskRes.rows[0] as { cnt: number } | undefined;

  return {
    stockValuationMinor: BigInt(row?.stock_val_minor ?? '0'),
    atRiskLots: riskRow?.cnt ?? 0,
    stockHealth: {
      inStock: row?.in_stock ?? 0,
      lowStock: row?.low_stock ?? 0,
      outOfStock: row?.out_of_stock ?? 0,
      oversold: row?.oversold ?? 0,
      totalSkus: row?.total_skus ?? 0,
    },
  };
}

export async function queryDashboardAgingAndTopSqlTx(
  tx: TezAccountTx,
  params: { organizationId: string; today: string; kind: 'ar' | 'ap' }
): Promise<DashboardAgingResult> {
  const isAr = params.kind === 'ar';
  const tbl = isAr ? sql.raw('sales_invoices') : sql.raw('supplier_bills');
  const partyTbl = isAr ? sql.raw('customers') : sql.raw('suppliers');
  const partyCol = isAr ? sql.raw('customer_id') : sql.raw('supplier_id');
  const numCol = isAr ? sql.raw('invoice_number') : sql.raw('bill_number');
  const docTypeVal = isAr ? 'SI' : 'VI';
  const partyLimit = isAr ? 20 : 10;

  const [aggRes, topPartiesRes, topDocsRes] = await Promise.all([
    tx.execute(sql`
      WITH open_docs AS (
        SELECT balance_due_minor AS bal,
               (${params.today}::date - due_date::date) AS days_past
        FROM ${tbl}
        WHERE organization_id = ${params.organizationId}
          AND doc_type = ${docTypeVal}
          AND status IN ('approved', 'partially_paid')
          AND balance_due_minor > 0
      )
      SELECT
        COALESCE(SUM(bal) FILTER (WHERE days_past <= 0), 0)::text AS cur,
        COALESCE(SUM(bal) FILTER (WHERE days_past BETWEEN 1 AND 30), 0)::text AS d1_30,
        COALESCE(SUM(bal) FILTER (WHERE days_past BETWEEN 31 AND 60), 0)::text AS d31_60,
        COALESCE(SUM(bal) FILTER (WHERE days_past BETWEEN 61 AND 90), 0)::text AS d61_90,
        COALESCE(SUM(bal) FILTER (WHERE days_past > 90), 0)::text AS d90_plus,
        COALESCE(SUM(bal), 0)::text AS total,
        COUNT(*) FILTER (WHERE days_past < 0)::int AS c_fut,
        COALESCE(SUM(bal) FILTER (WHERE days_past < 0), 0)::text AS a_fut,
        COUNT(*) FILTER (WHERE days_past = 0)::int AS c_cur,
        COALESCE(SUM(bal) FILTER (WHERE days_past = 0), 0)::text AS a_cur,
        COUNT(*) FILTER (WHERE days_past BETWEEN 1 AND 7)::int AS c_1_7,
        COALESCE(SUM(bal) FILTER (WHERE days_past BETWEEN 1 AND 7), 0)::text AS a_1_7,
        COUNT(*) FILTER (WHERE days_past BETWEEN 8 AND 14)::int AS c_8_14,
        COALESCE(SUM(bal) FILTER (WHERE days_past BETWEEN 8 AND 14), 0)::text AS a_8_14,
        COUNT(*) FILTER (WHERE days_past BETWEEN 15 AND 21)::int AS c_15_21,
        COALESCE(SUM(bal) FILTER (WHERE days_past BETWEEN 15 AND 21), 0)::text AS a_15_21,
        COUNT(*) FILTER (WHERE days_past BETWEEN 22 AND 28)::int AS c_22_28,
        COALESCE(SUM(bal) FILTER (WHERE days_past BETWEEN 22 AND 28), 0)::text AS a_22_28,
        COUNT(*) FILTER (WHERE days_past > 28)::int AS c_old,
        COALESCE(SUM(bal) FILTER (WHERE days_past > 28), 0)::text AS a_old
      FROM open_docs
    `),
    tx.execute(sql`
      SELECT d.${partyCol} AS party_id,
             COALESCE(p.business_name, 'Party') AS name,
             COUNT(*)::int AS open_count,
             SUM(d.balance_due_minor)::text AS bal
      FROM ${tbl} d
      LEFT JOIN ${partyTbl} p ON p.id = d.${partyCol} AND p.organization_id = ${params.organizationId}
      WHERE d.organization_id = ${params.organizationId}
        AND d.doc_type = ${docTypeVal}
        AND d.status IN ('approved', 'partially_paid')
        AND d.balance_due_minor > 0
      GROUP BY d.${partyCol}, p.business_name
      ORDER BY SUM(d.balance_due_minor) DESC
      LIMIT ${partyLimit}
    `),
    tx.execute(sql`
      SELECT d.${numCol} AS doc_number,
             COALESCE(p.business_name, 'Party') AS party_name,
             d.due_date,
             d.balance_due_minor::text AS bal
      FROM ${tbl} d
      LEFT JOIN ${partyTbl} p ON p.id = d.${partyCol} AND p.organization_id = ${params.organizationId}
      WHERE d.organization_id = ${params.organizationId}
        AND d.doc_type = ${docTypeVal}
        AND d.status IN ('approved', 'partially_paid')
        AND d.balance_due_minor > 0
      ORDER BY d.balance_due_minor DESC
      LIMIT 5
    `),
  ]);

  const a = aggRes.rows[0] as Record<string, string | number> | undefined;
  const n = (k: string) => minorToNumber(BigInt(String(a?.[k] ?? '0')));
  const c = (k: string) => Number(a?.[k] ?? 0);

  return {
    buckets: a
      ? { current: n('cur'), d1To30: n('d1_30'), d31To60: n('d31_60'), d61To90: n('d61_90'), d90Plus: n('d90_plus'), total: n('total') }
      : ZERO_BUCKETS,
    chart: [
      { key: 'future', label: 'Not Yet Due', count: c('c_fut'), amount: n('a_fut') },
      { key: 'current', label: 'Due Today', count: c('c_cur'), amount: n('a_cur') },
      { key: 'd1_7', label: '1–7 Days', count: c('c_1_7'), amount: n('a_1_7') },
      { key: 'd8_14', label: '8–14 Days', count: c('c_8_14'), amount: n('a_8_14') },
      { key: 'd15_21', label: '15–21 Days', count: c('c_15_21'), amount: n('a_15_21') },
      { key: 'd22_28', label: '22–28 Days', count: c('c_22_28'), amount: n('a_22_28') },
      { key: 'older', label: 'Older (>28d)', count: c('c_old'), amount: n('a_old') },
    ],
    topParties: (topPartiesRes.rows as Array<{ party_id: string; name: string; open_count: number; bal: string }>).map((r) => ({
      partyId: r.party_id, name: r.name, openCount: r.open_count, balanceDue: minorToNumber(BigInt(r.bal)),
    })),
    topDocs: (topDocsRes.rows as Array<{ doc_number: string; party_name: string; due_date: string; bal: string }>).map((r) => ({
      docNumber: r.doc_number, partyName: r.party_name, dueDate: r.due_date, balanceDue: minorToNumber(BigInt(r.bal)),
    })),
  };
}

export async function queryDashboardDivisionCashSqlTx(tx: TezAccountTx, organizationId: string): Promise<Map<string, bigint>> {
  const fastRes = await tx.execute(sql`
    SELECT a.business_unit_id,
           COALESCE(SUM(a.cash_amount_minor), 0)::text AS cash_minor,
           COUNT(*) FILTER (WHERE a.cash_amount_minor IS NULL)::int AS null_cnt
    FROM receipt_unit_allocations a
    INNER JOIN sales_receipts r ON r.id = a.settlement_id
    WHERE a.organization_id = ${organizationId}
      AND r.organization_id = ${organizationId}
      AND a.settlement_type = 'SR'
      AND r.status <> 'voided'
    GROUP BY a.business_unit_id
  `);
  const rows = fastRes.rows as Array<{ business_unit_id: string; cash_minor: string; null_cnt: number }>;

  if (rows.every((r) => r.null_cnt === 0)) {
    return new Map(rows.map((r) => [r.business_unit_id, BigInt(r.cash_minor)]));
  }

  /* Legacy fallback when historical allocations lack stored cash_amount_minor */
  const [rcpRows, allocRows] = await Promise.all([
    tx.select({ id: salesReceipts.id, status: salesReceipts.status, whtAmountMinor: salesReceipts.whtAmountMinor }).from(salesReceipts).where(and(eq(salesReceipts.organizationId, organizationId), ne(salesReceipts.status, 'voided'))),
    tx.select({ id: receiptUnitAllocations.id, settlementId: receiptUnitAllocations.settlementId, businessUnitId: receiptUnitAllocations.businessUnitId, allocatedAmountMinor: receiptUnitAllocations.allocatedAmountMinor, cashAmountMinor: receiptUnitAllocations.cashAmountMinor, createdAt: receiptUnitAllocations.createdAt }).from(receiptUnitAllocations).where(and(eq(receiptUnitAllocations.organizationId, organizationId), eq(receiptUnitAllocations.settlementType, 'SR'))),
  ]);

  return computeDivisionCashCollectedMap(rcpRows, allocRows);
}
