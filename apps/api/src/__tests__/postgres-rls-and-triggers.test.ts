import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import {
  businessUnits,
  createDb,
  journalEntries,
  journalLines,
  withTenantTx,
} from '@tallymatic/db';
import { createJobQueue, JOB_QUEUES } from '../infra/jobs.js';
import { nextDocumentNumberTx } from '../modules/ledger/document-sequence.js';
import { postJournalInTx } from '../modules/ledger/journal-writer.js';
import { bootstrapTenantOrg } from '../modules/tenant/bootstrap-tenant.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tallymatic_admin@127.0.0.1:5435/tallymatic';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tallymatic_app:tallymatic_app_dev@127.0.0.1:5435/tallymatic';

describe.skipIf(!process.env.RUN_PG_TESTS)('PostgreSQL 17 — RLS, Immutable Triggers, Concurrency & pg-boss', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('enforces multi-tenant RLS isolation as non-superuser tallymatic_app', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const tenantA = await bootstrapTenantOrg(adminDb, { name: `Tenant A ${suffix}`, slug: `ta-${suffix}` });
    const tenantB = await bootstrapTenantOrg(adminDb, { name: `Tenant B ${suffix}`, slug: `tb-${suffix}` });

    await withTenantTx(appDb, tenantA.org.id, (tx) =>
      postJournalInTx(tx, {
        organizationId: tenantA.org.id, branchId: tenantA.branch.id, voucherType: 'JN',
        entryDate: '2026-12-06', memo: 'Secret Tenant A',
        lines: [
          { accountCode: '711901', debitBaseMinor: 10000n, creditBaseMinor: 0n },
          { accountCode: '230901', debitBaseMinor: 0n, creditBaseMinor: 10000n },
        ],
      })
    );

    await withTenantTx(appDb, tenantB.org.id, (tx) =>
      postJournalInTx(tx, {
        organizationId: tenantB.org.id, branchId: tenantB.branch.id, voucherType: 'JN',
        entryDate: '2026-12-06', memo: 'Secret Tenant B',
        lines: [
          { accountCode: '711901', debitBaseMinor: 25000n, creditBaseMinor: 0n },
          { accountCode: '230901', debitBaseMinor: 0n, creditBaseMinor: 25000n },
        ],
      })
    );

    const visibleToA = await withTenantTx(appDb, tenantA.org.id, (tx) => tx.select().from(journalEntries));
    expect(visibleToA).toHaveLength(1);
    expect(visibleToA[0]!.memo).toBe('Secret Tenant A');

    await expect(
      withTenantTx(appDb, tenantA.org.id, (tx) =>
        tx.insert(businessUnits).values({ organizationId: tenantB.org.id, code: 'HACK', name: 'Cross-Tenant' })
      )
    ).rejects.toThrow(/row-level security policy/);
  });

  it('physically blocks UPDATE and DELETE on posted journals via triggers', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const tenant = await bootstrapTenantOrg(adminDb, { name: `Immut ${suffix}`, slug: `immut-${suffix}` });

    const je = await withTenantTx(appDb, tenant.org.id, (tx) =>
      postJournalInTx(tx, {
        organizationId: tenant.org.id, branchId: tenant.branch.id, voucherType: 'EP',
        entryDate: '2026-12-06', memo: 'Immutable Expense',
        lines: [
          { accountCode: '711901', debitBaseMinor: 5000n, creditBaseMinor: 0n },
          { accountCode: '230901', debitBaseMinor: 0n, creditBaseMinor: 5000n },
        ],
      })
    );

    await expect(
      withTenantTx(appDb, tenant.org.id, (tx) =>
        tx.update(journalEntries).set({ entryDate: '2026-12-01' }).where(eq(journalEntries.id, je.id))
      )
    ).rejects.toThrow(/immutable/i);

    await expect(
      withTenantTx(appDb, tenant.org.id, (tx) => tx.delete(journalEntries).where(eq(journalEntries.id, je.id)))
    ).rejects.toThrow(/cannot be deleted/i);

    await expect(
      withTenantTx(appDb, tenant.org.id, (tx) =>
        tx.update(journalLines).set({ debitBaseMinor: 999999n }).where(eq(journalLines.journalEntryId, je.id))
      )
    ).rejects.toThrow(/immutable/i);
  });

  it('generates gapless document numbers under 10 concurrent transactions', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const tenant = await bootstrapTenantOrg(adminDb, { name: `Conc ${suffix}`, slug: `conc-${suffix}` });

    const first = await withTenantTx(appDb, tenant.org.id, (tx) =>
      nextDocumentNumberTx(tx, tenant.org.id, tenant.branch.id, 'SI')
    );
    expect(first).toBe('SI-0001');

    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        withTenantTx(appDb, tenant.org.id, (tx) =>
          nextDocumentNumberTx(tx, tenant.org.id, tenant.branch.id, 'SI')
        )
      )
    );
    const sorted = [...results].sort();
    expect(new Set(sorted).size).toBe(10);
    expect(sorted[0]).toBe('SI-0002');
    expect(sorted[9]).toBe('SI-0011');
  });

  it('runs pg-boss transactional Postgres job queue without Redis', async () => {
    const boss = await createJobQueue(ADMIN_URL);
    try {
      const jobId = await boss.send(JOB_QUEUES.TENANT_BACKUP_EXPORT, { orgId: 'test-org' });
      expect(jobId).toBeTruthy();
      const fetched = await boss.fetch<{ orgId: string }>(JOB_QUEUES.TENANT_BACKUP_EXPORT);
      expect(fetched).toHaveLength(1);
      expect(fetched[0]!.data.orgId).toBe('test-org');
      await boss.complete(JOB_QUEUES.TENANT_BACKUP_EXPORT, fetched[0]!.id);
    } finally {
      await boss.stop({ graceful: true, timeout: 2000 });
    }
  });
});
