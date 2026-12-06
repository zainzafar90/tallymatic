import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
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
import { todayIsoDate } from '../infra/tenant-context.js';
import { postJournalInTx } from '../modules/ledger/journal-writer.js';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { ensureDemoShopSeeded } from '../modules/tenant/seed-demo-shop.js';
import { recordTranchePayment } from '../modules/tranches/tranche-payment.service.js';
import { expectPgReject } from './pg-test-helpers.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tallymatic_admin@127.0.0.1:5435/tallymatic';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tallymatic_app:tallymatic_app_dev@127.0.0.1:5435/tallymatic';

describe.skipIf(!process.env.RUN_PG_TESTS)('PostgreSQL 17 — Terminal State Guards & Idempotency Replay', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('enforces PDC cleared CHECK constraint and blocks exiting terminal states via DB trigger', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const { orgId } = await ensureDemoShopSeeded(adminDb, appDb, `pdc-fsm-${suffix}`);

    const { pdcId } = await withTenantTx(appDb, orgId, async (tx) => {
      const [bank] = await tx.select().from(accounts).where(eq(accounts.code, NOMINAL_CODES.CURRENT_BANK));
      const [customer] = await tx.select().from(customers);
      const [pdc] = await tx
        .insert(postDatedCheques)
        .values({
          organizationId: orgId,
          direction: 'PDCR',
          partyType: 'customer',
          partyId: customer?.id ?? crypto.randomUUID(),
          bankAccountId: bank?.id ?? crypto.randomUUID(),
          issuingBankName: 'Meezan Bank',
          chequeNumber: `CHQ-${suffix}`,
          chequeDate: today,
          depositDate: today,
          amountMinor: 500000n,
          status: 'received',
        })
        .returning();

      const presented = transition(pdcMachine, 'received', 'PRESENT', {});

      if (pdc) {
        await tx.update(postDatedCheques).set({ status: presented.to }).where(eq(postDatedCheques.id, pdc.id));
      }

      return { pdcId: pdc?.id ?? '' };
    });

    await expectPgReject(
      withTenantTx(appDb, orgId, (tx) =>
        tx.update(postDatedCheques).set({ status: 'cleared' }).where(eq(postDatedCheques.id, pdcId))
      ),
      /chk_pdc_cleared_has_settlement/
    );

    const settlementUuid = crypto.randomUUID();
    const cleared = transition(pdcMachine, 'presented', 'CLEAR', { clearedSettlementId: settlementUuid });
    await withTenantTx(appDb, orgId, (tx) =>
      tx
        .update(postDatedCheques)
        .set({ status: cleared.to, clearedSettlementId: settlementUuid })
        .where(eq(postDatedCheques.id, pdcId))
    );

    await expectPgReject(
      withTenantTx(appDb, orgId, (tx) =>
        tx.update(postDatedCheques).set({ status: 'returned' }).where(eq(postDatedCheques.id, pdcId))
      ),
      /terminal status/i
    );

    await expectPgReject(
      withTenantTx(appDb, orgId, (tx) => tx.delete(postDatedCheques).where(eq(postDatedCheques.id, pdcId))),
      /terminal status/i
    );
  });

  it('requires linked reversal entry before posted->reversed and freezes terminal reversed state', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const { orgId } = await ensureDemoShopSeeded(adminDb, appDb, `chk-fsm-${suffix}`);

    const [invoice] = await withTenantTx(appDb, orgId, (tx) => tx.select().from(salesInvoices));
    await expectPgReject(
      withTenantTx(appDb, orgId, (tx) =>
        tx.update(salesInvoices).set({ status: 'paid' }).where(eq(salesInvoices.id, invoice?.id ?? ''))
      ),
      /chk_si_paid_zero_balance/
    );

    const [branch] = await withTenantTx(appDb, orgId, (tx) => tx.select().from(branches));
    const branchId = branch?.id ?? '';
    const je = await withTenantTx(appDb, orgId, (tx) =>
      postJournalInTx(tx, {
        organizationId: orgId,
        branchId,
        voucherType: 'JN',
        entryDate: today,
        memo: 'Will be reversed',
        lines: [
          { accountCode: NOMINAL_CODES.OFFICE_MAINTENANCE, debitBaseMinor: 1000n, creditBaseMinor: 0n },
          { accountCode: NOMINAL_CODES.CASH_ON_HAND, debitBaseMinor: 0n, creditBaseMinor: 1000n },
        ],
      })
    );

    /* Unlinked posted->reversed must fail */
    await expectPgReject(
      withTenantTx(appDb, orgId, (tx) =>
        tx.update(journalEntries).set({ status: 'reversed' }).where(eq(journalEntries.id, je.id))
      ),
      /reversed_by_entry_id/i
    );

    const unrelatedJe = await withTenantTx(appDb, orgId, (tx) =>
      postJournalInTx(tx, {
        organizationId: orgId, branchId, voucherType: 'JN', entryDate: today, memo: 'Unrelated entry',
        lines: [
          { accountCode: NOMINAL_CODES.CASH_ON_HAND, debitBaseMinor: 1000n, creditBaseMinor: 0n },
          { accountCode: NOMINAL_CODES.OFFICE_MAINTENANCE, debitBaseMinor: 0n, creditBaseMinor: 1000n },
        ],
      })
    );

    await expectPgReject(
      withTenantTx(appDb, orgId, (tx) =>
        tx.update(journalEntries).set({ status: 'reversed', reversedByEntryId: unrelatedJe.id }).where(eq(journalEntries.id, je.id))
      ),
      /reversal_of_entry_id/i
    );

    const revJe = await withTenantTx(appDb, orgId, (tx) =>
      postJournalInTx(tx, {
        organizationId: orgId, branchId, voucherType: 'JN', entryDate: today, reversalOfEntryId: je.id, memo: 'Reversal of original',
        lines: [
          { accountCode: NOMINAL_CODES.CASH_ON_HAND, debitBaseMinor: 1000n, creditBaseMinor: 0n },
          { accountCode: NOMINAL_CODES.OFFICE_MAINTENANCE, debitBaseMinor: 0n, creditBaseMinor: 1000n },
        ],
      })
    );

    await withTenantTx(appDb, orgId, (tx) =>
      tx
        .update(journalEntries)
        .set({ status: 'reversed', reversedByEntryId: revJe.id })
        .where(eq(journalEntries.id, je.id))
    );

    await expectPgReject(
      withTenantTx(appDb, orgId, (tx) =>
        tx.update(journalEntries).set({ memo: 'Tamper after reverse' }).where(eq(journalEntries.id, je.id))
      ),
      /strictly terminal/i
    );
  });

  it('replays identical tranche payment and rejects Idempotency-Key payload mismatch with 409', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const { orgId } = await ensureDemoShopSeeded(adminDb, appDb, `idem-fsm-${suffix}`);
    const [customer] = await withTenantTx(appDb, orgId, (tx) => tx.select().from(customers));
    const [invoice] = await withTenantTx(appDb, orgId, (tx) =>
      tx.select().from(salesInvoices).where(eq(salesInvoices.customerId, customer?.id ?? ''))
    );
    const key = `mobile-4g-retry-${suffix}`;

    const first = await recordTranchePayment(appDb, {
      organizationId: orgId, customerId: customer?.id ?? '', invoiceId: invoice?.id ?? '',
      paymentDate: today, amountMajor: 2000, whtMajor: 0, allocationMode: 'pro_rata',
      paymentMode: 'cash', bankAccountCode: NOMINAL_CODES.CASH_ON_HAND, idempotencyKey: key,
    });
    expect(first.replayed).toBe(false);

    const retry = await recordTranchePayment(appDb, {
      organizationId: orgId, customerId: customer?.id ?? '', invoiceId: invoice?.id ?? '',
      paymentDate: today, amountMajor: 2000, whtMajor: 0, allocationMode: 'pro_rata',
      paymentMode: 'cash', bankAccountCode: NOMINAL_CODES.CASH_ON_HAND, idempotencyKey: key,
    });
    expect(retry.replayed).toBe(true);
    expect(retry.voucherNo).toBe(first.voucherNo);
    expect(retry.receipt.id).toBe(first.receipt.id);

    await expect(
      recordTranchePayment(appDb, {
        organizationId: orgId, customerId: customer?.id ?? '', invoiceId: invoice?.id ?? '',
        paymentDate: today, amountMajor: 3500, whtMajor: 0, allocationMode: 'pro_rata',
        paymentMode: 'cash', bankAccountCode: NOMINAL_CODES.CASH_ON_HAND, idempotencyKey: key,
      })
    ).rejects.toThrow(/different request payload/i);

    const receipts = await withTenantTx(appDb, orgId, (tx) => tx.select().from(salesReceipts));
    expect(receipts).toHaveLength(2);
  });
});
