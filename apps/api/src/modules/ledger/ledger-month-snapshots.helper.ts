import { sql } from 'drizzle-orm';
import type { TallymaticTx } from '@tallymatic/db';
import { planMonthSnapshotSplit, type LiveDateRange } from './gl-month-range.helper.js';

export interface HybridAccountTotalsResult {
  totalsByAcctId: Map<string, { dr: bigint; cr: bigint }>;
  staleMonths: string[];
  usedSnapshotMonths: string[];
}

function buildRangePredicate(ranges: LiveDateRange[]) {
  const parts = ranges.map((r) => {
    if (r.from && r.to) {
      return sql`(je.entry_date >= ${r.from} AND je.entry_date <= ${r.to})`;
    }

    if (r.from) {
      return sql`(je.entry_date >= ${r.from})`;
    }

    if (r.to) {
      return sql`(je.entry_date <= ${r.to})`;
    }

    return sql`TRUE`;
  });

  return sql`(${sql.join(parts, sql` OR `)})`;
}

async function queryLiveRangeTotalsTx(
  tx: TallymaticTx,
  params: {
    organizationId: string;
    liveRanges: LiveDateRange[];
    useIndexOnlySaop: boolean;
    buFilterLive: ReturnType<typeof sql>;
    projFilterLive: ReturnType<typeof sql>;
  }
) {
  const { organizationId, liveRanges, useIndexOnlySaop, buFilterLive, projFilterLive } = params;

  if (liveRanges.length === 0) {
    return { rows: [] };
  }

  if (useIndexOnlySaop) {
    return tx.execute(sql`
      SELECT jl.account_id,
             COALESCE(SUM(jl.debit_base_minor), 0)::text AS dr,
             COALESCE(SUM(jl.credit_base_minor), 0)::text AS cr
      FROM journal_lines jl
      WHERE jl.organization_id = ${organizationId}
        AND jl.journal_entry_id = ANY(ARRAY(
          SELECT je.id
          FROM journal_entries je
          WHERE je.organization_id = ${organizationId}
            AND je.status IN ('posted', 'reversed')
            AND ${buildRangePredicate(liveRanges)}
        ))
        ${buFilterLive}
        ${projFilterLive}
      GROUP BY jl.account_id
    `);
  }

  return tx.execute(sql`
    SELECT jl.account_id,
           COALESCE(SUM(jl.debit_base_minor), 0)::text AS dr,
           COALESCE(SUM(jl.credit_base_minor), 0)::text AS cr
    FROM journal_lines jl
    INNER JOIN journal_entries je ON jl.journal_entry_id = je.id
    WHERE jl.organization_id = ${organizationId}
      AND je.organization_id = ${organizationId}
      AND je.status IN ('posted', 'reversed')
      AND ${buildRangePredicate(liveRanges)}
      ${buFilterLive}
      ${projFilterLive}
    GROUP BY jl.account_id
  `);
}

export async function queryHybridAccountTotalsTx(
  tx: TallymaticTx,
  params: {
    organizationId: string;
    fromDate?: string;
    toDate?: string;
    businessUnitId?: string;
    branchId?: string;
    projectId?: string;
  }
): Promise<HybridAccountTotalsResult> {
  const { organizationId, fromDate, toDate, businessUnitId, branchId, projectId } = params;
  const [metaRes, validRes] = await Promise.all([
    tx.execute(sql`
      SELECT TO_CHAR((NOW() AT TIME ZONE 'UTC') - INTERVAL '1 day', 'YYYY-MM') AS closed_before,
             (
               SELECT MIN(entry_date) FROM journal_entries
               WHERE organization_id = ${organizationId} AND status IN ('posted', 'reversed')
             ) AS min_entry_date
    `),
    tx.execute(sql`
      SELECT m.year_month
      FROM account_month_snapshot_manifests m
      LEFT JOIN account_month_epochs e
        ON e.organization_id = m.organization_id AND e.year_month = m.year_month
      WHERE m.organization_id = ${organizationId}
        AND m.year_month < TO_CHAR((NOW() AT TIME ZONE 'UTC') - INTERVAL '1 day', 'YYYY-MM')
        AND m.built_epoch = COALESCE(e.epoch, 0)
    `),
  ]);

  const metaRow = metaRes.rows[0] as { closed_before?: string; min_entry_date?: string | null } | undefined;
  const minEntryDate = metaRow?.min_entry_date ?? null;
  const closedBefore = metaRow?.closed_before ?? '';

  if (!minEntryDate) {
    return { totalsByAcctId: new Map(), staleMonths: [], usedSnapshotMonths: [] };
  }

  /* Snapshots carry no branch; branch totals read live lines */
  const validMonths = new Set(branchId ? [] : (validRes.rows as Array<{ year_month: string }>).map((r) => r.year_month));
  const plan = planMonthSnapshotSplit({ minEntryDate, closedBefore, validMonths, fromDate, toDate });
  const buFilterSnap = businessUnitId ? sql`AND s.business_unit_id = ${businessUnitId}::uuid` : sql``;
  const projFilterSnap = projectId ? sql`AND s.project_id = ${projectId}::uuid` : sql``;
  const buFilterLive = businessUnitId ? sql`AND jl.business_unit_id = ${businessUnitId}::uuid` : sql``;
  const branchFilterLive = branchId ? sql`AND jl.branch_id = ${branchId}::uuid` : sql``;
  const projFilterLive = projectId ? sql`AND jl.project_id = ${projectId}::uuid` : sql``;

  const [snapRes, liveRes] = await Promise.all([
    plan.coveredMonths.length > 0
      ? tx.execute(sql`
          SELECT s.account_id,
                 COALESCE(SUM(s.debit_base_minor), 0)::text AS dr,
                 COALESCE(SUM(s.credit_base_minor), 0)::text AS cr
          FROM account_monthly_snapshots s
          WHERE s.organization_id = ${organizationId}
            AND s.year_month IN (${sql.join(plan.coveredMonths.map((ym) => sql`${ym}`), sql`, `)})
            ${buFilterSnap}
            ${projFilterSnap}
          GROUP BY s.account_id
        `)
      : Promise.resolve({ rows: [] }),
    queryLiveRangeTotalsTx(tx, {
      organizationId,
      liveRanges: plan.liveRanges,
      useIndexOnlySaop: plan.coveredMonths.length > 0,
      buFilterLive: sql`${buFilterLive} ${branchFilterLive}`,
      projFilterLive,
    }),
  ]);

  const totalsByAcctId = new Map<string, { dr: bigint; cr: bigint }>();

  for (const r of [...snapRes.rows, ...liveRes.rows] as Array<{ account_id: string; dr: string; cr: string }>) {
    const prev = totalsByAcctId.get(r.account_id);
    const dr = BigInt(r.dr);
    const cr = BigInt(r.cr);

    totalsByAcctId.set(r.account_id, prev ? { dr: prev.dr + dr, cr: prev.cr + cr } : { dr, cr });
  }

  return { totalsByAcctId, staleMonths: plan.staleMonths, usedSnapshotMonths: plan.coveredMonths };
}
