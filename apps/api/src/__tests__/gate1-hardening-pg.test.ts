import { describe, expect, it } from 'vitest';
import { addDaysIso } from '@tallymatic/accounting-core';
import { createDb } from '@tallymatic/db';
import { createApp } from '../app.js';
import { todayIsoDate } from '../infra/tenant-context.js';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { ensureDemoShopSeeded } from '../modules/tenant/seed-demo-shop.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tallymatic_admin@127.0.0.1:5435/tallymatic';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tallymatic_app:tallymatic_app_dev@127.0.0.1:5435/tallymatic';

interface OverviewShape {
  org: { id: string };
  customers: Array<{
    id: string;
    businessName: string;
    invoices: Array<{
      id: string;
      balanceDue: number;
      lines: Array<{ id: string; businessUnitName: string }>;
    }>;
  }>;
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Gate #1 Security, RBAC & Edge-Case Hardening on PostgreSQL 17', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('rejects unauthenticated requests with 401 and ignores forged X-Org-Id headers', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const orgA = await ensureDemoShopSeeded(adminDb, appDb, `sec-a-${suffix}`);
    const orgB = await ensureDemoShopSeeded(adminDb, appDb, `sec-b-${suffix}`);

    const strictApp = createApp({ db: appDb, adminDb });
    const unauthed = await strictApp.request('/api/khata/overview', {
      headers: { 'X-Org-Id': orgB.orgId },
    });
    expect(unauthed.status).toBe(401);

    const sessionApp = createApp({
      db: appDb,
      adminDb,
      resolveSession: async () => ({
        organizationId: orgA.orgId,
        actorId: orgA.ownerUserId,
        actorRole: 'clerk',
        canOverrideWarranty: false,
      }),
    });

    const forged = await sessionApp.request('/api/khata/overview', {
      headers: { 'X-Org-Id': orgB.orgId },
    });
    expect(forged.status).toBe(200);
    const payload = (await forged.json()) as OverviewShape;
    expect(payload.org.id).toBe(orgA.orgId);
  });

  it('enforces clerk RBAC on expired claims, rejects non-bank nominals & manual multi-bill', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const { orgId, ownerUserId } = await ensureDemoShopSeeded(adminDb, appDb, `rbac-${suffix}`);
    const clerkApp = createApp({
      db: appDb,
      adminDb,
      resolveSession: async () => ({
        organizationId: orgId,
        actorId: ownerUserId,
        actorRole: 'clerk',
        canOverrideWarranty: false,
      }),
    });

    const ov = (await (await clerkApp.request('/api/khata/overview')).json()) as OverviewShape;
    const bismillah = ov.customers.find((cust) => cust.businessName.includes('Bismillah'));
    const inv1 = bismillah?.invoices[0];
    const panelLine = inv1?.lines.find((line) => line.businessUnitName === 'Panels');

    if (!bismillah || !inv1 || !panelLine) {
      throw new Error('Seeded invoice fixture missing');
    }

    /* Clerk cannot force expired warranty override -> 403 */
    const expiredOverride = await clerkApp.request('/api/claims', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customerId: bismillah.id,
        invoiceId: inv1.id,
        invoiceLineId: panelLine.id,
        claimDate: addDaysIso(today, 90),
        qty: 1,
        resolution: 'invoice_credit',
        approvedAmountMajor: '2000',
        managerOverrideExpired: true,
        reason: 'Expired override attempt by clerk',
      }),
    });
    expect(expiredOverride.status).toBe(403);

    /* Non-bank nominal on tranche -> 400 */
    const badBank = await clerkApp.request('/api/sales/tranches', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customerId: bismillah.id,
        invoiceId: inv1.id,
        paymentDate: today,
        amountMajor: '1000',
        bankAccountCode: NOMINAL_CODES.SALES_INCOME,
        allocationMode: 'pro_rata',
      }),
    });
    expect(badBank.status).toBe(400);

    /* Manual allocation on All Open Bills (without invoiceId) -> 400 */
    const badManual = await clerkApp.request('/api/sales/tranches', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customerId: bismillah.id,
        paymentDate: today,
        amountMajor: '1000',
        allocationMode: 'manual',
      }),
    });
    expect(badManual.status).toBe(400);
  });

  it('allows post-payment claim on paid invoice and rejects cumulative claim overruns', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const { orgId, ownerUserId } = await ensureDemoShopSeeded(adminDb, appDb, `paid-clm-${suffix}`);
    const ownerApp = createApp({
      db: appDb,
      adminDb,
      resolveSession: async () => ({
        organizationId: orgId,
        actorId: ownerUserId,
        actorRole: 'owner',
        canOverrideWarranty: true,
      }),
    });

    const ov = (await (await ownerApp.request('/api/khata/overview')).json()) as OverviewShape;
    const bismillah = ov.customers.find((cust) => cust.businessName.includes('Bismillah'));
    const inv1 = bismillah?.invoices[0];
    const panelLine = inv1?.lines.find((line) => line.businessUnitName === 'Panels');

    if (!bismillah || !inv1 || !panelLine) {
      throw new Error('Seeded invoice fixture missing');
    }

    /* Pay remaining 10,000 so invoice transitions to paid */
    const settleRes = await ownerApp.request('/api/sales/tranches', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `pay-full-${suffix}` },
      body: JSON.stringify({
        customerId: bismillah.id,
        invoiceId: inv1.id,
        paymentDate: today,
        amountMajor: '10000',
        allocationMode: 'pro_rata',
      }),
    });
    expect(settleRes.status).toBe(201);

    /* Duplicate key with different payload -> 409 */
    const mismatchRes = await ownerApp.request('/api/sales/tranches', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `pay-full-${suffix}` },
      body: JSON.stringify({
        customerId: bismillah.id,
        invoiceId: inv1.id,
        paymentDate: today,
        amountMajor: '9000',
        allocationMode: 'pro_rata',
      }),
    });
    expect(mismatchRes.status).toBe(409);

    /* Post-payment warranty credit claim on fully paid invoice succeeds cleanly */
    const postPaidClaim = await ownerApp.request('/api/claims', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `post-paid-clm-${suffix}` },
      body: JSON.stringify({
        customerId: bismillah.id,
        invoiceId: inv1.id,
        invoiceLineId: panelLine.id,
        claimDate: today,
        qty: 1,
        resolution: 'invoice_credit',
        approvedAmountMajor: '5000',
        surplusMode: 'unit_customer_credit',
        reason: 'Post-settlement defect covered by warranty',
      }),
    });
    expect(postPaidClaim.status).toBe(201);

    /* Second claim on same 1-qty line exceeds claimable qty -> 400 */
    const overrun = await ownerApp.request('/api/claims', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customerId: bismillah.id,
        invoiceId: inv1.id,
        invoiceLineId: panelLine.id,
        claimDate: today,
        qty: 1,
        resolution: 'invoice_credit',
        approvedAmountMajor: '1000',
        reason: 'Duplicate claim on already claimed item',
      }),
    });
    expect(overrun.status).toBe(400);
  });
});
