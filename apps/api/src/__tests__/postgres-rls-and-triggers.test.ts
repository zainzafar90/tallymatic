import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import {
  accounts,
  branches,
  businessUnits,
  createDb,
  customers,
  journalEntries,
  journalLines,
  salesInvoices,
  withTenantTx,
} from '@tallymatic/db';
import { createJobQueue, JOB_QUEUES } from '../infra/jobs.js';
import { todayIsoDate } from '../infra/tenant-context.js';
import { nextDocumentNumberTx } from '../modules/ledger/document-sequence.js';
import { postJournalInTx } from '../modules/ledger/journal-writer.js';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { bootstrapTenantOrg } from '../modules/tenant/bootstrap-tenant.js';
import { expectPgReject } from './pg-test-helpers.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tallymatic_admin@127.0.0.1:5435/tallymatic';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tallymatic_app:tallymatic_app_dev@127.0.0.1:5435/tallymatic';

describe.skipIf(!process.env.RUN_PG_TESTS)('PostgreSQL 17 — RLS, Composite FKs, Immutable Triggers & Concurrency', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('enforces multi-tenant RLS and blocks cross-tenant composite FK references', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const tenantA = await bootstrapTenantOrg(adminDb, { name: `Tenant A ${suffix}`, slug: `ta-${suffix}` });
    const tenantB = await bootstrapTenantOrg(adminDb, { name: `Tenant B ${suffix}`, slug: `tb-${suffix}` });

    await withTenantTx(appDb, tenantA.org.id, (tx) =>
      postJournalInTx(tx, {
        organizationId: tenantA.org.id, branchId: tenantA.branch.id, voucherType: 'JN',
        entryDate: today, memo: 'Secret Tenant A',
        lines: [
          { accountCode: NOMINAL_CODES.CASH_ON_HAND, debitBaseMinor: 10000n, creditBaseMinor: 0n },
          { accountCode: NOMINAL_CODES.OWNER_CAPITAL, debitBaseMinor: 0n, creditBaseMinor: 10000n },
        ],
      })
    );

    const visibleToA = await withTenantTx(appDb, tenantA.org.id, (tx) => tx.select().from(journalEntries));
    expect(visibleToA).toHaveLength(1);
    expect(visibleToA[0]?.memo).toBe('Secret Tenant A');

    await expectPgReject(
      withTenantTx(appDb, tenantA.org.id, (tx) =>
        tx.insert(businessUnits).values({ organizationId: tenantB.org.id, code: 'HACK', name: 'Cross-Tenant' })
      ),
      /row-level security policy/
    );

    /* Cross-tenant customer FK fails even as admin */
    const [custB] = await adminDb
      .insert(customers)
      .values({ organizationId: tenantB.org.id, accountNumber: 'CUS-B1', businessName: 'Tenant B Buyer' })
      .returning();

    await expectPgReject(
      adminDb.insert(salesInvoices).values({
        organizationId: tenantA.org.id, branchId: tenantA.branch.id, docType: 'SI',
        invoiceNumber: `CROSS-${suffix}`, customerId: custB?.id ?? crypto.randomUUID(),
        invoiceDate: today, dueDate: today, subtotalMinor: 1000n, totalMinor: 1000n, balanceDueMinor: 1000n,
      }),
      /fk_si_org_customer|foreign key/i
    );
  });

  it('blocks direct posted inserts, draft->reversed skips, unbalanced posting, and duplicate branchless vouchers', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const tenant = await bootstrapTenantOrg(adminDb, { name: `Immut ${suffix}`, slug: `immut-${suffix}` });

    /* Direct insert with status='posted' must fail */
    await expectPgReject(
      withTenantTx(appDb, tenant.org.id, (tx) =>
        tx.insert(journalEntries).values({
          organizationId: tenant.org.id, branchId: tenant.branch.id, voucherType: 'JN',
          voucherNo: `DIRECT-${suffix}`, entryDate: today, status: 'posted',
        })
      ),
      /inserted as draft/i
    );

    const je = await withTenantTx(appDb, tenant.org.id, (tx) =>
      postJournalInTx(tx, {
        organizationId: tenant.org.id, branchId: tenant.branch.id, voucherType: 'EP',
        entryDate: today, memo: 'Immutable Expense',
        lines: [
          { accountCode: NOMINAL_CODES.OFFICE_MAINTENANCE, debitBaseMinor: 5000n, creditBaseMinor: 0n },
          { accountCode: NOMINAL_CODES.CURRENT_BANK, debitBaseMinor: 0n, creditBaseMinor: 5000n },
        ],
      })
    );

    const [cashAcct] = await withTenantTx(appDb, tenant.org.id, (tx) =>
      tx.select().from(accounts).where(eq(accounts.code, NOMINAL_CODES.CASH_ON_HAND))
    );

    await expectPgReject(
      withTenantTx(appDb, tenant.org.id, (tx) =>
        tx.insert(journalLines).values({
          organizationId: tenant.org.id, journalEntryId: je.id, lineNo: 3,
          accountId: cashAcct?.id ?? crypto.randomUUID(), debitBaseMinor: 100n, creditBaseMinor: 0n,
        })
      ),
      /immutable/i
    );

    /* Unbalanced draft cannot become posted OR jump straight to reversed */
    const [unbalancedDraft] = await withTenantTx(appDb, tenant.org.id, async (tx) => {
      const [draft] = await tx
        .insert(journalEntries)
        .values({
          organizationId: tenant.org.id, branchId: null, voucherType: 'JN',
          voucherNo: `BAD-${suffix}`, entryDate: today, status: 'draft',
        })
        .returning();

      if (draft && cashAcct) {
        await tx.insert(journalLines).values({
          organizationId: tenant.org.id, journalEntryId: draft.id, lineNo: 1,
          accountId: cashAcct.id, debitTxnMinor: 500n, creditTxnMinor: 0n, debitBaseMinor: 500n, creditBaseMinor: 0n,
        });
      }

      return [draft];
    });

    await expectPgReject(
      withTenantTx(appDb, tenant.org.id, (tx) =>
        tx.update(journalEntries).set({ status: 'posted' }).where(eq(journalEntries.id, unbalancedDraft?.id ?? crypto.randomUUID()))
      ),
      /unbalanced|2 lines/i
    );

    await expectPgReject(
      withTenantTx(appDb, tenant.org.id, (tx) =>
        tx.update(journalEntries).set({ status: 'reversed' }).where(eq(journalEntries.id, unbalancedDraft?.id ?? crypto.randomUUID()))
      ),
      /cannot transition directly/i
    );

    /* Duplicate branchless voucher number must be blocked */
    await expectPgReject(
      withTenantTx(appDb, tenant.org.id, (tx) =>
        tx.insert(journalEntries).values({
          organizationId: tenant.org.id, branchId: null, voucherType: 'JN',
          voucherNo: `BAD-${suffix}`, entryDate: today, status: 'draft',
        })
      ),
      /uq_je_org_voucher_branchless|duplicate key/i
    );
  });

  it('generates gapless FY-tagged & branch-isolated numbers under 10 concurrent transactions', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const tenant = await bootstrapTenantOrg(adminDb, { name: `Conc ${suffix}`, slug: `conc-${suffix}` });
    const [branchTwo] = await withTenantTx(appDb, tenant.org.id, (tx) =>
      tx.insert(branches).values({ organizationId: tenant.org.id, code: 'BR2', name: 'Second Branch', isDefault: false }).returning()
    );
    const fy1 = await withTenantTx(appDb, tenant.org.id, (tx) => nextDocumentNumberTx(tx, tenant.org.id, tenant.branch.id, 'SI', 'FY2026-27'));
    const fy2 = await withTenantTx(appDb, tenant.org.id, (tx) => nextDocumentNumberTx(tx, tenant.org.id, tenant.branch.id, 'SI', 'FY2027-28'));
    const br2No = await withTenantTx(appDb, tenant.org.id, (tx) => nextDocumentNumberTx(tx, tenant.org.id, branchTwo?.id ?? tenant.branch.id, 'SI', 'FY2026-27'));
    expect(fy1).toBe('SI-MAIN-2627-0001');
    expect(fy2).toBe('SI-MAIN-2728-0001');
    expect(br2No).toBe('SI-BR2-2627-0001');

    await withTenantTx(appDb, tenant.org.id, async (tx) => {
      for (const item of [
        { brId: tenant.branch.id, no: fy1 },
        { brId: tenant.branch.id, no: fy2 },
        { brId: branchTwo?.id ?? tenant.branch.id, no: br2No },
      ]) {
        await postJournalInTx(tx, {
          organizationId: tenant.org.id, branchId: item.brId, voucherType: 'SI', voucherNo: item.no, entryDate: today,
          lines: [
            { accountCode: NOMINAL_CODES.DEBTORS, debitBaseMinor: 100n, creditBaseMinor: 0n },
            { accountCode: NOMINAL_CODES.SALES_INCOME, debitBaseMinor: 0n, creditBaseMinor: 100n },
          ],
        });
      }
    });

    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        withTenantTx(appDb, tenant.org.id, (tx) =>
          nextDocumentNumberTx(tx, tenant.org.id, tenant.branch.id, 'SI', 'FY2026-27')
        )
      )
    );
    const sorted = [...results].sort();
    expect(new Set(sorted).size).toBe(10);
    expect(sorted[0]).toBe('SI-MAIN-2627-0002');
    expect(sorted[9]).toBe('SI-MAIN-2627-0011');
  });

  it('runs pg-boss transactional Postgres job queue without Redis', async () => {
    const boss = await createJobQueue(ADMIN_URL);

    try {
      const jobId = await boss.send(JOB_QUEUES.TENANT_BACKUP_EXPORT, { orgId: 'test-org' });
      expect(jobId).toBeTruthy();
      const fetched = await boss.fetch<{ orgId: string }>(JOB_QUEUES.TENANT_BACKUP_EXPORT);
      expect(fetched).toHaveLength(1);
      expect(fetched[0]?.data.orgId).toBe('test-org');

      if (fetched[0]) {
        await boss.complete(JOB_QUEUES.TENANT_BACKUP_EXPORT, fetched[0].id);
      }
    } finally {
      await boss.stop({ graceful: true, timeout: 2000 });
    }
  });
});
