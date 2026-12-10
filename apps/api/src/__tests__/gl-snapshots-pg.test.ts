import { eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { computeProfitAndLoss, computeTrialBalance, type LedgerAccount } from '@tezaccount/accounting-core';
import { accounts, createDb, journalEntries, journalLines, projects, withTenantTx } from '@tezaccount/db';
import type { AccountCategory } from '@tezaccount/shared';
import { todayIsoDate } from '../infra/tenant-context.js';
import { assembleJournalEntries } from '../modules/ledger/accounting-rows.helper.js';
import { buildClosedMonthSnapshots } from '../modules/ledger/ledger-month-snapshot-builder.helper.js';
import { queryHybridAccountTotalsTx } from '../modules/ledger/ledger-month-snapshots.helper.js';
import { deriveProfitAndLossFromTb, queryAccrualTrialBalanceSqlTx } from '../modules/ledger/ledger-sql-aggregate.helper.js';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { createStressApp, postJson } from './perf-load-stress.helper.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tezaccount_admin@127.0.0.1:5435/tezaccount';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tezaccount_app:tezaccount_app_dev@127.0.0.1:5435/tezaccount';

async function postManualEntry(
  appDb: ReturnType<typeof createDb>,
  orgId: string,
  params: { voucherNo: string; entryDate: string; debitAcctId: string; creditAcctId: string; amountMinor: bigint; businessUnitId?: string; projectId?: string }
) {
  return withTenantTx(appDb, orgId, async (tx) => {
    const [je] = await tx
      .insert(journalEntries)
      .values({ organizationId: orgId, voucherType: 'JN', voucherNo: params.voucherNo, entryDate: params.entryDate, memo: 'Snapshot parity test', status: 'draft' })
      .returning();

    if (!je) {
      throw new Error('Failed to insert journal entry');
    }

    await tx.insert(journalLines).values([
      { organizationId: orgId, journalEntryId: je.id, lineNo: 1, accountId: params.debitAcctId, businessUnitId: params.businessUnitId ?? null, projectId: params.projectId ?? null, debitTxnMinor: params.amountMinor, debitBaseMinor: params.amountMinor },
      { organizationId: orgId, journalEntryId: je.id, lineNo: 2, accountId: params.creditAcctId, businessUnitId: params.businessUnitId ?? null, projectId: params.projectId ?? null, creditTxnMinor: params.amountMinor, creditBaseMinor: params.amountMinor },
    ]);
    await tx.update(journalEntries).set({ status: 'posted', postedAt: new Date() }).where(eq(journalEntries.id, je.id));

    return je.id;
  });
}

describe.skipIf(!process.env.RUN_PG_TESTS)('PostgreSQL 17 Epoch-Fenced Closed-Month GL Snapshots Suite', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('matches JS TB & P&L bit-for-bit across live, snapshotted, partial-boundary, backdated-invalidated, and multi-tenant RLS paths', async () => {
    const today = todayIsoDate();
    const curYm = today.slice(0, 7);
    const { org, app, suffix } = await createStressApp(adminDb, appDb, 'glsnapA');
    const { org: orgB } = await createStressApp(adminDb, appDb, 'glsnapB');
    const u1 = ((await (await postJson(app, '/api/masters/business-units', { code: 'S1', name: 'Unit One', priorityRank: 1 })).json()) as { businessUnit: { id: string } }).businessUnit.id;
    const u2 = ((await (await postJson(app, '/api/masters/business-units', { code: 'S2', name: 'Unit Two', priorityRank: 2 })).json()) as { businessUnit: { id: string } }).businessUnit.id;

    const { acctRows, projId, cashId, revId, expId } = await withTenantTx(appDb, org.id, async (tx) => {
      const aRows = await tx
        .select({ id: accounts.id, code: accounts.code, name: accounts.name, category: accounts.category, isBankOrCash: accounts.isBankOrCash })
        .from(accounts)
        .where(eq(accounts.organizationId, org.id));
      const [proj] = await tx.insert(projects).values({ organizationId: org.id, code: `PRJ-${suffix.slice(-4)}`, name: 'Solar Rollout' }).returning();
      const byCode = new Map(aRows.map((a) => [a.code, a.id]));

      return {
        acctRows: aRows,
        projId: proj?.id ?? '',
        cashId: byCode.get(NOMINAL_CODES.CASH_ON_HAND) ?? '',
        revId: byCode.get(NOMINAL_CODES.SALES_INCOME) ?? '',
        expId: byCode.get(NOMINAL_CODES.COGS) ?? '',
      };
    });

    /* Seed 3 past months (2025-10, 2025-11, 2026-01), leave 2025-12 empty, plus current open month */
    await postManualEntry(appDb, org.id, { voucherNo: `SN-${suffix}-1`, entryDate: '2025-10-08', debitAcctId: cashId, creditAcctId: revId, amountMinor: 100_000n, businessUnitId: u1, projectId: projId });
    await postManualEntry(appDb, org.id, { voucherNo: `SN-${suffix}-2`, entryDate: '2025-10-22', debitAcctId: expId, creditAcctId: cashId, amountMinor: 25_000n, businessUnitId: u2 });
    await postManualEntry(appDb, org.id, { voucherNo: `SN-${suffix}-3`, entryDate: '2025-11-12', debitAcctId: cashId, creditAcctId: revId, amountMinor: 200_000n, businessUnitId: u1 });
    await postManualEntry(appDb, org.id, { voucherNo: `SN-${suffix}-4`, entryDate: '2026-01-05', debitAcctId: cashId, creditAcctId: revId, amountMinor: 150_000n, businessUnitId: u2, projectId: projId });
    await postManualEntry(appDb, org.id, { voucherNo: `SN-${suffix}-5`, entryDate: '2026-01-20', debitAcctId: expId, creditAcctId: cashId, amountMinor: 40_000n, businessUnitId: u1 });
    await postManualEntry(appDb, org.id, { voucherNo: `SN-${suffix}-6`, entryDate: today, debitAcctId: cashId, creditAcctId: revId, amountMinor: 90_000n, businessUnitId: u1 });

    /* Helper to assert exact row-for-row SQL vs JS parity */
    async function assertExactParity(opts?: { fromDate?: string; toDate?: string; businessUnitId?: string; projectId?: string; excludeBankAccounts?: boolean }) {
      return withTenantTx(appDb, org.id, async (tx) => {
        const [allE, allL] = await Promise.all([
          tx.select().from(journalEntries).where(eq(journalEntries.organizationId, org.id)),
          tx.select().from(journalLines).where(eq(journalLines.organizationId, org.id)),
        ]);
        const bankIds = new Set(acctRows.filter((a) => a.isBankOrCash).map((a) => a.id));
        const visL = opts?.excludeBankAccounts ? allL.filter((l) => !bankIds.has(l.accountId)) : allL;
        const catalog = new Map<string, LedgerAccount>(acctRows.map((a) => [a.code, { code: a.code, name: a.name, category: a.category as AccountCategory }]));
        const jsEntries = assembleJournalEntries(allE, visL, new Map(acctRows.map((a) => [a.id, a.code])));
        const jsTb = computeTrialBalance(jsEntries, catalog, opts);
        const jsPnl = computeProfitAndLoss(jsEntries, catalog, opts);
        const hybrid = await queryHybridAccountTotalsTx(tx, { organizationId: org.id, ...opts });
        const sqlTb = await queryAccrualTrialBalanceSqlTx(tx, { organizationId: org.id, acctRows, ...opts });

        expect(sqlTb).toEqual(jsTb);
        expect(deriveProfitAndLossFromTb(sqlTb, opts?.businessUnitId)).toEqual(jsPnl);

        return hybrid;
      }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
    }

    /* 1. Before any snapshots exist: 100% live exact balances + staleMonths reported */
    const preSnap = await assertExactParity();

    expect(preSnap.usedSnapshotMonths).toEqual([]);
    expect(preSnap.staleMonths).toEqual(expect.arrayContaining(['2025-10', '2025-11', '2025-12', '2026-01']));

    /* Current month posting must NOT touch account_month_epochs (zero checkout contention) */
    const curEpochCount = await withTenantTx(appDb, org.id, (tx) =>
      tx.execute(sql`SELECT COUNT(*)::int AS cnt FROM account_month_epochs WHERE organization_id = ${org.id} AND year_month = ${curYm}`)
    );

    expect((curEpochCount.rows[0] as { cnt?: number } | undefined)?.cnt).toBe(0);

    /* 2. Build snapshots for closed months + verify current open month is skipped */
    const buildRes = await buildClosedMonthSnapshots(appDb, org.id, ['2025-10', '2025-11', '2025-12', '2026-01', curYm], { wait: true });

    expect(buildRes.built).toEqual(['2025-10', '2025-11', '2025-12', '2026-01']);
    expect(buildRes.skipped).toContain(curYm);

    /* Verify parity across full range, partial boundaries, pure-snapshot month, BU, project, and bank-masked */
    const postFull = await assertExactParity();

    expect(postFull.usedSnapshotMonths).toEqual(expect.arrayContaining(['2025-10', '2025-11', '2025-12', '2026-01']));
    const postPartial = await assertExactParity({ fromDate: '2025-10-15', toDate: '2026-01-10' });

    expect(postPartial.usedSnapshotMonths).toEqual(['2025-11', '2025-12']);
    const pureMonth = await assertExactParity({ fromDate: '2025-11-01', toDate: '2025-11-30' });

    expect(pureMonth.usedSnapshotMonths).toEqual(['2025-11']);
    await assertExactParity({ businessUnitId: u1 });
    await assertExactParity({ projectId: projId });
    await assertExactParity({ excludeBankAccounts: true });

    /* 3. Backdated entry into already-snapshotted 2025-10 bumps epoch & invalidates IMMEDIATELY before rebuild */
    await postManualEntry(appDb, org.id, { voucherNo: `SN-${suffix}-BACK`, entryDate: '2025-10-19', debitAcctId: cashId, creditAcctId: revId, amountMinor: 77_000n, businessUnitId: u1 });
    const afterBackdate = await assertExactParity();

    expect(afterBackdate.usedSnapshotMonths).not.toContain('2025-10');
    expect(afterBackdate.usedSnapshotMonths).toEqual(expect.arrayContaining(['2025-11', '2025-12', '2026-01']));
    expect(afterBackdate.staleMonths).toContain('2025-10');

    /* 4. Stale-publication fence: older built_epoch is ignored even if snapshot values differ */
    await withTenantTx(appDb, org.id, async (tx) => {
      await tx.execute(sql`
        UPDATE account_monthly_snapshots SET debit_base_minor = 999999999
        WHERE organization_id = ${org.id} AND year_month = '2025-10'
      `);
    });
    const fenced = await assertExactParity();

    expect(fenced.usedSnapshotMonths).not.toContain('2025-10');

    /* 5. Rebuild 2025-10 -> snapshot catches up to new epoch; also race build + backdated post concurrently */
    const rebuild = await buildClosedMonthSnapshots(appDb, org.id, ['2025-10'], { wait: true });

    expect(rebuild.built).toEqual(['2025-10']);
    const afterRebuild = await assertExactParity();

    expect(afterRebuild.usedSnapshotMonths).toContain('2025-10');

    /* Concurrent build + backdated posting into 2025-11 must never expose a stale total */
    await Promise.all([
      buildClosedMonthSnapshots(appDb, org.id, ['2025-11'], { wait: true }),
      postManualEntry(appDb, org.id, { voucherNo: `SN-${suffix}-RACE`, entryDate: '2025-11-25', debitAcctId: cashId, creditAcctId: revId, amountMinor: 33_000n, businessUnitId: u2 }),
    ]);
    await assertExactParity();
    await buildClosedMonthSnapshots(appDb, org.id, ['2025-11'], { wait: true });
    const afterRaceRebuild = await assertExactParity();

    expect(afterRaceRebuild.usedSnapshotMonths).toContain('2025-11');

    const crossTenant = await withTenantTx(appDb, orgB.id, (tx) =>
      tx.execute(sql`
        SELECT (SELECT COUNT(*)::int FROM account_monthly_snapshots) AS s_cnt,
               (SELECT COUNT(*)::int FROM account_month_snapshot_manifests) AS m_cnt,
               (SELECT COUNT(*)::int FROM account_month_epochs) AS e_cnt
      `)
    );
    const ct = crossTenant.rows[0] as { s_cnt?: number; m_cnt?: number; e_cnt?: number } | undefined;

    expect(ct).toEqual({ s_cnt: 0, m_cnt: 0, e_cnt: 0 });
  });
});
