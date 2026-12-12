import { eq, sql } from 'drizzle-orm';
import PgBoss from 'pg-boss';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDb, salesInvoices, withTenantTx } from '@tezaccount/db';
import { loadApiConfig } from '../config/env.js';
import { JOB_QUEUES } from '../infra/jobs.js';
import { setLogSinkForTest, type LogRecord } from '../infra/logger.js';
import { registerReconciliationWorker, runDailyReconciliation } from '../modules/reconciliation/reconciliation.worker.js';
import { bankAccountCode, settlementShop } from './settlement-history.fixture.js';
import { db, shop, today } from './workflow-shop.fixture.js';

const connectionString = loadApiConfig().databaseAdminUrl;
const adminDb = createDb(connectionString);
const queue = JOB_QUEUES.ACCOUNTING_RECONCILIATION;

describe.skipIf(!process.env.RUN_PG_TESTS)('Daily accounting worker', () => {
  afterEach(() => setLogSinkForTest(null));

  it('warns on missing Sales Credit attribution without masking one minor unit of fresh drift', async () => {
    const { orgId, invoice, receipt, post, line } = await settlementShop();
    const issue = async (invoiceId: string, qty: number, refundMode = 'credit_khata') => {
      const { credit } = await post<{ credit: { id: string } }>('sales/credits', {
        invoiceId, creditDate: today, restockType: 'good_stock', refundMode, refundBankAccountCode: bankAccountCode,
        lines: [{ productId: line.productId, qty }],
      });

      return credit.id;
    };
    const partial = await invoice();
    const refunded = await invoice();
    const current = await invoice();

    await receipt(partial, '800');
    await receipt(refunded, '1000');
    const olderCredit = await issue(partial, 0.4);
    const olderRefund = await issue(refunded, 0.15, 'cash_refund');
    const freshCredit = await issue(current, 0.1);
    const records: LogRecord[] = [];

    setLogSinkForTest(record => records.push(record));
    await withTenantTx(db, orgId, async tx => {
      await tx.execute(sql`CREATE TEMP TABLE sales_invoices ON COMMIT DROP AS SELECT * FROM public.sales_invoices`);
      await tx.execute(sql`UPDATE pg_temp.sales_invoices SET reference = NULL, credited_minor = 0 WHERE id IN (${olderCredit}, ${olderRefund})`);
      await tx.execute(sql`
        CREATE TEMP TABLE audit_logs ON COMMIT DROP AS
        SELECT * FROM public.audit_logs WHERE entity_id NOT IN (${olderCredit}, ${olderRefund})
      `);
      await tx.execute(sql`
        CREATE TEMP TABLE journal_entries ON COMMIT DROP AS
        SELECT id, organization_id, voucher_type, status,
          CASE WHEN source_entity_type = 'sales_credit_refund' THEN 'sales_refund' ELSE source_entity_type END AS source_entity_type
        FROM public.journal_entries
      `);
      const run = () => runDailyReconciliation(tx, tx);

      expect(await run()).toMatchObject({ failed: 0, unresolved: 1, unresolvedCredits: 2, receivables: 0 });
      await tx.execute(sql`UPDATE pg_temp.sales_invoices SET balance_due_minor = balance_due_minor + 1 WHERE id = ${current}`);
      await expect(run()).rejects.toThrow('Daily accounting reconciliation failed');
      await tx.execute(sql`UPDATE pg_temp.sales_invoices SET balance_due_minor = balance_due_minor - 1 WHERE id = ${current}`);
      await tx.execute(sql`UPDATE pg_temp.sales_invoices SET credited_minor = credited_minor + 1 WHERE id = ${freshCredit}`);
      await expect(run()).rejects.toThrow('Daily accounting reconciliation failed');
      await tx.execute(sql`UPDATE pg_temp.sales_invoices SET credited_minor = credited_minor - 1 WHERE id = ${freshCredit}`);
      expect(await run()).toMatchObject({ failed: 0, unresolvedCredits: 2 });
    });
    expect(records).toMatchObject([
      { event: 'reconciliation.unresolved', level: 'warn', unresolvedCredits: 2 },
      { event: 'reconciliation.failed', receivables: 1, slices: 1, unresolvedCredits: 2 },
      { event: 'reconciliation.failed', receivables: 1, slices: 0, unresolvedCredits: 2 },
      { event: 'reconciliation.unresolved', level: 'warn', unresolvedCredits: 2 },
    ]);
  });

  it('schedules daily, fails on drift, then completes after recovery without logging record data', async () => {
    const { orgId, invoice, customerId } = await settlementShop();
    const other = await shop();
    const invoiceId = await invoice();
    const setBalance = (balanceDueMinor: bigint) => withTenantTx(db, orgId, tx =>
      tx.update(salesInvoices).set({ balanceDueMinor }).where(eq(salesInvoices.id, invoiceId)));
    const records: LogRecord[] = [];
    const boss = new PgBoss({ connectionString, schema: 'pgboss_reconciliation', pollingIntervalSeconds: 0.5, schedule: false });

    async function run(state: 'failed' | 'completed') {
      const id = await boss.send(queue, {}, { retryLimit: 0 });

      if (!id) {
        throw new Error('Missing reconciliation job');
      }

      await vi.waitFor(async () => {
        expect((await boss.getJobById(queue, id))?.state).toBe(state);
      }, { timeout: 5000 });
    }

    await boss.start();

    try {
      await boss.createQueue(queue);
      await adminDb.transaction(async tx => {
        await tx.execute(sql`
          CREATE TEMP TABLE organizations ON COMMIT DROP AS
            SELECT id, status FROM public.organizations WHERE id IN (${orgId}, ${other.orgId})
        `);
        await tx.execute(sql`INSERT INTO organizations VALUES (gen_random_uuid(), 'inactive')`);
        await registerReconciliationWorker(boss, tx, db);
        expect(await boss.getSchedules()).toContainEqual(expect.objectContaining({ name: queue, cron: '15 3 * * *', timezone: 'Asia/Karachi', options: expect.objectContaining({ retryLimit: 0, expireInSeconds: 3600 }) }));
        await setBalance(100001n);
        setLogSinkForTest(record => records.push(record));
        await run('failed');
        await setBalance(100000n);
        await run('completed');
        expect(records).toMatchObject([
          { level: 'error', event: 'reconciliation.failed', queue, organizations: 2, failed: 1, errors: 0, receivables: 1, slices: 1,
            failures: [{ organizationHash: expect.stringMatching(/^[a-f0-9]{16}$/), checks: ['receivables', 'slices'] }] },
          { level: 'info', event: 'reconciliation.completed', queue, organizations: 2, failed: 0, errors: 0, receivables: 0, slices: 0 },
        ]);

        for (const value of [orgId, other.orgId, invoiceId, customerId, '100001', 'Dual Party']) {
          expect(JSON.stringify(records)).not.toContain(value);
        }
      });
    } finally {
      await boss.stop({ graceful: true, timeout: 2000 });
    }
  }, 15000);

  it('fails visibly when Organization discovery or a tenant read is unavailable', async () => {
    const { orgId } = await shop();
    const records: LogRecord[] = [];

    setLogSinkForTest(record => records.push(record));
    await adminDb.transaction(async tx => {
      await tx.execute(sql`CREATE TEMP TABLE organizations ON COMMIT DROP AS SELECT id, status FROM public.organizations WHERE id = ${orgId}`);
      await tx.execute(sql`INSERT INTO organizations VALUES (gen_random_uuid(), 'active')`);
      await expect(runDailyReconciliation(tx, db)).rejects.toThrow('Daily accounting reconciliation failed');
      await tx.execute(sql`ALTER TABLE organizations RENAME COLUMN status TO unavailable`);
      await expect(runDailyReconciliation(tx, db)).rejects.toThrow('Organization scan failed');
    });
    expect(records).toMatchObject([
      { level: 'error', event: 'reconciliation.failed', organizations: 2, failed: 1, errors: 1, failures: [{ checks: ['tenant_read'] }] },
      { level: 'error', event: 'reconciliation.failed', errors: 1 },
    ]);
    expect(JSON.stringify(records)).not.toMatch(/Failed query|unavailable|params:|organization_id/);
  });
});
