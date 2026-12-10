import { sql } from 'drizzle-orm';
import { withTenantTx, type TezAccountDb } from '@tezaccount/db';
import { isValidYearMonth, lastDayOfYearMonth } from './gl-month-range.helper.js';

const inFlightMonthKeys = new Set<string>();
const pendingRefreshes = new Set<Promise<void>>();
let lastSnapshotRefreshError: { organizationId: string; months: string[]; message: string; at: string } | null = null;

export function getLastSnapshotRefreshError() {
  return lastSnapshotRefreshError;
}

function isSerializationError(err: unknown): boolean {
  const code = (err as { code?: string; cause?: { code?: string } } | null)?.code
    ?? (err as { cause?: { code?: string } } | null)?.cause?.code;

  return code === '40001' || code === '40P01';
}

async function buildSingleMonthSnapshot(
  db: TezAccountDb,
  organizationId: string,
  ym: string,
  wait: boolean
): Promise<'built' | 'current' | 'skipped'> {
  const startDate = `${ym}-01`;
  const endDate = lastDayOfYearMonth(ym);

  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      const outcome = await withTenantTx(
        db,
        organizationId,
        async (tx) => {
          const gate = await tx.execute(sql`
            SELECT (${ym} < TO_CHAR((NOW() AT TIME ZONE 'UTC') - INTERVAL '1 day', 'YYYY-MM')) AS is_closed,
                   pg_try_advisory_xact_lock(hashtext(${organizationId}), hashtext(${`glsnap:${ym}`})) AS locked
          `);
          const g = gate.rows[0] as { is_closed?: boolean; locked?: boolean } | undefined;

          if (!g?.is_closed) {
            return 'skipped' as const;
          }

          if (!g.locked) {
            return 'busy' as const;
          }

          const stateRes = await tx.execute(sql`
            SELECT COALESCE((SELECT epoch FROM account_month_epochs WHERE organization_id = ${organizationId} AND year_month = ${ym}), 0)::text AS cur_epoch,
                   (SELECT built_epoch FROM account_month_snapshot_manifests WHERE organization_id = ${organizationId} AND year_month = ${ym})::text AS built_epoch
          `);
          const s = stateRes.rows[0] as { cur_epoch?: string; built_epoch?: string | null } | undefined;
          const curEpoch = BigInt(s?.cur_epoch ?? '0');

          if (s?.built_epoch !== null && s?.built_epoch !== undefined && BigInt(s.built_epoch) >= curEpoch) {
            return 'current' as const;
          }

          await tx.execute(sql`
            DELETE FROM account_monthly_snapshots
            WHERE organization_id = ${organizationId} AND year_month = ${ym}
          `);
          const ins = await tx.execute(sql`
            INSERT INTO account_monthly_snapshots (
              organization_id, year_month, account_id, business_unit_id, project_id,
              debit_base_minor, credit_base_minor, line_count, built_epoch
            )
            SELECT ${organizationId}::uuid, ${ym}, jl.account_id, jl.business_unit_id, jl.project_id,
                   COALESCE(SUM(jl.debit_base_minor), 0)::bigint,
                   COALESCE(SUM(jl.credit_base_minor), 0)::bigint,
                   COUNT(*)::int,
                   ${curEpoch.toString()}::bigint
            FROM journal_lines jl
            INNER JOIN journal_entries je ON jl.journal_entry_id = je.id
            WHERE jl.organization_id = ${organizationId}
              AND je.organization_id = ${organizationId}
              AND je.status IN ('posted', 'reversed')
              AND je.entry_date >= ${startDate}
              AND je.entry_date <= ${endDate}
            GROUP BY jl.account_id, jl.business_unit_id, jl.project_id
          `);
          const rowCount = ins.rowCount ?? 0;

          await tx.execute(sql`
            INSERT INTO account_month_snapshot_manifests (organization_id, year_month, built_epoch, row_count, built_at)
            VALUES (${organizationId}::uuid, ${ym}, ${curEpoch.toString()}::bigint, ${rowCount}, NOW())
            ON CONFLICT (organization_id, year_month)
            DO UPDATE SET built_epoch = EXCLUDED.built_epoch, row_count = EXCLUDED.row_count, built_at = NOW()
            WHERE account_month_snapshot_manifests.built_epoch <= EXCLUDED.built_epoch
          `);

          return 'built' as const;
        },
        { isolationLevel: 'repeatable read' }
      );

      if (outcome !== 'busy') {
        return outcome;
      }

      if (!wait) {
        return 'skipped';
      }

      await new Promise((resolve) => setTimeout(resolve, 25));
    } catch (err) {
      if (!isSerializationError(err) || attempt === 4) {
        throw err;
      }
    }
  }

  return 'skipped';
}

export async function buildClosedMonthSnapshots(
  db: TezAccountDb,
  organizationId: string,
  yearMonths: string[],
  opts?: { wait?: boolean }
): Promise<{ built: string[]; skipped: string[] }> {
  const uniqueMonths = [...new Set(yearMonths)].filter(isValidYearMonth).sort();
  const built: string[] = [];
  const skipped: string[] = [];

  for (const ym of uniqueMonths) {
    const res = await buildSingleMonthSnapshot(db, organizationId, ym, Boolean(opts?.wait));

    if (res === 'built') {
      built.push(ym);
    } else {
      skipped.push(ym);
    }
  }

  return { built, skipped };
}

export function scheduleSnapshotRefresh(
  db: TezAccountDb,
  organizationId: string,
  staleMonths: string[]
): void {
  if (staleMonths.length === 0) {
    return;
  }

  const batch = [...new Set(staleMonths)]
    .filter(isValidYearMonth)
    .sort((a, b) => b.localeCompare(a))
    .filter((ym) => !inFlightMonthKeys.has(`${organizationId}:${ym}`))
    .slice(0, 12);

  if (batch.length === 0) {
    return;
  }

  for (const ym of batch) {
    inFlightMonthKeys.add(`${organizationId}:${ym}`);
  }

  const task = buildClosedMonthSnapshots(db, organizationId, batch, { wait: false })
    .then(() => undefined)
    .catch((err: unknown) => {
      lastSnapshotRefreshError = {
        organizationId,
        months: batch,
        message: err instanceof Error ? err.message : String(err),
        at: new Date().toISOString(),
      };
    })
    .finally(() => {
      for (const ym of batch) {
        inFlightMonthKeys.delete(`${organizationId}:${ym}`);
      }

      pendingRefreshes.delete(task);
    });

  pendingRefreshes.add(task);
}

export async function flushPendingSnapshotRefreshes(): Promise<void> {
  if (pendingRefreshes.size === 0) {
    return;
  }

  await Promise.allSettled([...pendingRefreshes]);
}
