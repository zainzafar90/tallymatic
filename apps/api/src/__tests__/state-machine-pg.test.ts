import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { pdcMachine, transition } from '@tallymatic/accounting-core';
import {
  accounts,
  branches,
  createDb,
  customers,
  journalEntries,
  postDatedCheques,
  salesInvoices,
  salesReceipts,
  withTenantTx,
} from '@tallymatic/db';
import { postJournalInTx } from '../modules/ledger/journal-writer.js';
import { ensureDemoShopSeeded } from '../modules/tenant/seed-demo-shop.js';
import { recordTranchePayment } from '../modules/tranches/tranche-payment.service.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tallymatic_admin@127.0.0.1:5435/tallymatic';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tallymatic_app:tallymatic_app_dev@127.0.0.1:5435/tallymatic';

describe.skipIf(!process.env.RUN_PG_TESTS)('PostgreSQL 17 — Terminal State Guards & Idempotency Replay', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('enforces PDC cleared CHECK constraint and blocks exiting terminal states via DB trigger', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const { orgId } = await ensureDemoShopSeeded(adminDb, appDb, `pdc-fsm-${suffix}`);

    const { pdcId } = await withTenantTx(appDb, orgId, async (tx) => {
      const [bank] = await tx.select().from(accounts).where(eq(accounts.code, '230902'));
      const [customer] = await tx.select().from(customers);
      const [pdc] = await tx
        .insert(postDatedCheques)
        .values({
          organizationId: orgId, direction: 'PDCR', partyType: 'customer',
          partyId: customer!.id, bankAccountId: bank!.id, issuingBankName: 'Meezan Bank',
          chequeNumber: `CHQ-${suffix}`, chequeDate: '2026-12-06', depositDate: '2026-12-10',
          amountMinor: 500000n, status: 'received',
        })
        .returning();

      const presented = transition(pdcMachine, 'received', 'PRESENT', {});
      await tx.update(postDatedCheques).set({ status: presented.to }).where(eq(postDatedCheques.id, pdc!.id));
      return { pdcId: pdc!.id };
    });

    await expect(
      withTenantTx(appDb, orgId, (tx) =>
        tx.update(postDatedCheques).set({ status: 'cleared' }).where(eq(postDatedCheques.id, pdcId))
      )
    ).rejects.toThrow(/chk_pdc_cleared_has_settlement/);

    const settlementUuid = crypto.randomUUID();
    const cleared = transition(pdcMachine, 'presented', 'CLEAR', { clearedSettlementId: settlementUuid });
    await withTenantTx(appDb, orgId, (tx) =>
      tx.update(postDatedCheques)
        .set({ status: cleared.to, clearedSettlementId: settlementUuid })
        .where(eq(postDatedCheques.id, pdcId))
    );

    await expect(
      withTenantTx(appDb, orgId, (tx) =>
        tx.update(postDatedCheques).set({ status: 'returned' }).where(eq(postDatedCheques.id, pdcId))
      )
    ).rejects.toThrow(/terminal status/i);

    await expect(
      withTenantTx(appDb, orgId, (tx) => tx.delete(postDatedCheques).where(eq(postDatedCheques.id, pdcId)))
    ).rejects.toThrow(/terminal status/i);
  });

  it('enforces paid-invoice zero-balance CHECK and terminal reversed-journal trigger', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const { orgId } = await ensureDemoShopSeeded(adminDb, appDb, `chk-fsm-${suffix}`);

    const [invoice] = await withTenantTx(appDb, orgId, (tx) => tx.select().from(salesInvoices));
    await expect(
      withTenantTx(appDb, orgId, (tx) =>
        tx.update(salesInvoices).set({ status: 'paid' }).where(eq(salesInvoices.id, invoice!.id))
      )
    ).rejects.toThrow(/chk_si_paid_zero_balance/);

    const [branch] = await withTenantTx(appDb, orgId, (tx) => tx.select().from(branches));
    const je = await withTenantTx(appDb, orgId, (tx) =>
      postJournalInTx(tx, {
        organizationId: orgId, branchId: branch!.id, voucherType: 'JN',
        entryDate: '2026-12-06', memo: 'Will be reversed',
        lines: [
          { accountCode: '711901', debitBaseMinor: 1000n, creditBaseMinor: 0n },
          { accountCode: '230901', debitBaseMinor: 0n, creditBaseMinor: 1000n },
        ],
      })
    );

    await withTenantTx(appDb, orgId, (tx) =>
      tx.update(journalEntries).set({ status: 'reversed' }).where(eq(journalEntries.id, je.id))
    );

    await expect(
      withTenantTx(appDb, orgId, (tx) =>
        tx.update(journalEntries).set({ memo: 'Tamper after reverse' }).where(eq(journalEntries.id, je.id))
      )
    ).rejects.toThrow(/strictly terminal/i);
  });

  it('replays identical tranche payment response on duplicate Idempotency-Key without double-posting', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const { orgId } = await ensureDemoShopSeeded(adminDb, appDb, `idem-fsm-${suffix}`);
    const [customer] = await withTenantTx(appDb, orgId, (tx) => tx.select().from(customers));
    const [invoice] = await withTenantTx(appDb, orgId, (tx) => tx.select().from(salesInvoices));
    const key = `mobile-4g-retry-${suffix}`;

    const first = await recordTranchePayment(appDb, {
      organizationId: orgId,
      customerId: customer!.id,
      invoiceId: invoice!.id,
      paymentDate: '2026-12-06',
      amountMajor: 2000,
      whtMajor: 0,
      allocationMode: 'pro_rata',
      paymentMode: 'cash',
      bankAccountCode: '230901',
      idempotencyKey: key,
    });
    expect(first.replayed).toBe(false);

    const retry = await recordTranchePayment(appDb, {
      organizationId: orgId,
      customerId: customer!.id,
      invoiceId: invoice!.id,
      paymentDate: '2026-12-06',
      amountMajor: 2000,
      whtMajor: 0,
      allocationMode: 'pro_rata',
      paymentMode: 'cash',
      bankAccountCode: '230901',
      idempotencyKey: key,
    });
    expect(retry.replayed).toBe(true);
    expect(retry.voucherNo).toBe(first.voucherNo);
    expect(retry.receipt.id).toBe(first.receipt.id);

    const receipts = await withTenantTx(appDb, orgId, (tx) => tx.select().from(salesReceipts));
    expect(receipts).toHaveLength(2);
  });
});
