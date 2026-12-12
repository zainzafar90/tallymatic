import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { claims, createDb, stockLots, withTenantTx } from '@tezaccount/db';
import { createApp } from '../app.js';
import { todayIsoDate } from '../infra/tenant-context.js';
import { ensureDemoShopSeeded } from '../modules/tenant/seed-demo-shop.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tezaccount_admin@127.0.0.1:5435/tezaccount';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tezaccount_app:tezaccount_app_dev@127.0.0.1:5435/tezaccount';

interface OverviewPayload {
  businessUnits: Array<{ id: string; name: string }>;
  customers: Array<{
    id: string;
    businessName: string;
    liveKhataToken: string;
    invoices: Array<{
      id: string;
      balanceDue: number;
      lines: Array<{ id: string; businessUnitName: string }>;
    }>;
  }>;
}

interface ShelfPayload {
  claims: Array<{
    id: string;
    supplierRmaStatus: string;
    interUnitClearings: Array<{ fromUnitName: string; toUnitName: string; amount: number }>;
  }>;
}

interface StatementsPayload {
  trialBalance: { isBalanced: boolean; totalClosingDebit: number; totalClosingCredit: number };
  profitAndLoss: { revenue: number; costOfSales: number };
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Hono OpenAPI + PostgreSQL 17 End-to-End Workflow', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('executes 15k -> 5k -> 7k -> 4k claim -> RMA -> per-unit balanced TB & Cash P&L', async () => {
    const slug = `e2e-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const { orgId, ownerUserId } = await ensureDemoShopSeeded(adminDb, appDb, slug);
    const app = createApp({
      releaseSha: 'a'.repeat(40),
      db: appDb,
      adminDb,
      resolveSession: async () => ({
        organizationId: orgId,
        actorId: ownerUserId,
        actorRole: 'owner',
        canOverrideWarranty: true,
      }),
    });

    const health = await app.request('/api/health');
    expect(health.status).toBe(200);
    expect(health.headers.get('X-TezAccount-Revision')).toBe('a'.repeat(40));
    const healthBody = (await health.json()) as { ok: boolean; db: string; fiscalMode: string };
    expect(healthBody).toEqual({ ok: true, db: 'up', fiscalMode: 'off' });

    const openapi = await app.request('/api/openapi.json');
    expect(openapi.status).toBe(200);
    const spec = (await openapi.json()) as { openapi: string; paths: Record<string, unknown> };
    expect(spec.openapi).toBe('3.1.0');
    expect(spec.paths['/api/sales/tranches']).toBeDefined();

    const catalog = await app.request('/api/reports/catalog');
    const catBody = (await catalog.json()) as { totalEngines: number; totalPresets: number };
    expect(catBody.totalEngines).toBeGreaterThanOrEqual(22);
    expect(catBody.totalPresets).toBeGreaterThanOrEqual(45);

    const ovRes = await app.request('/api/khata/overview');
    const ov = (await ovRes.json()) as OverviewPayload;
    const bismillah = ov.customers.find((cust) => cust.businessName.includes('Bismillah'));
    const inv1 = bismillah?.invoices[0];
    expect(bismillah).toBeDefined();
    expect(inv1?.balanceDue).toBe(10000);

    if (!bismillah || !inv1) {
      return;
    }

    const pubRes = await app.request(`/api/public/khata/${bismillah.liveKhataToken}`);
    expect(pubRes.status).toBe(200);

    const t2 = await app.request('/api/sales/tranches', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `tranche-7k-${slug}` },
      body: JSON.stringify({
        customerId: bismillah.id,
        invoiceId: inv1.id,
        paymentDate: today,
        amountMajor: '7000.00',
        allocationMode: 'pro_rata',
      }),
    });
    expect(t2.status, await t2.clone().text()).toBe(201);

    const panelLine = inv1.lines.find((line) => line.businessUnitName === 'Panels');
    expect(panelLine).toBeDefined();

    if (!panelLine) {
      return;
    }

    const clm = await app.request('/api/claims', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `claim-4k-${slug}` },
      body: JSON.stringify({
        customerId: bismillah.id,
        invoiceId: inv1.id,
        invoiceLineId: panelLine.id,
        claimDate: today,
        qty: 1,
        resolution: 'invoice_credit',
        approvedAmountMajor: '4000.00',
        surplusMode: 'cross_offset_with_clearing',
        reason: 'Touch screen unresponsive under warranty',
      }),
    });
    expect(clm.status).toBe(201);

    const swRes = await app.request('/api/inventory/shelf-warranty');
    const sw = (await swRes.json()) as ShelfPayload;
    const loggedClaim = sw.claims[0];
    expect(loggedClaim?.supplierRmaStatus).toBe('open_with_supplier');
    expect(loggedClaim?.interUnitClearings).toHaveLength(2);

    if (!loggedClaim) {
      return;
    }

    const totalClearing = loggedClaim.interUnitClearings.reduce((sum, row) => sum + row.amount, 0);
    expect(totalClearing).toBe(1400);

    /* Verify quarantine lot is tracked and relieved by RMA settlement */
    const [claimRow] = await withTenantTx(appDb, orgId, (tx) =>
      tx.select().from(claims).where(eq(claims.id, loggedClaim.id))
    );
    expect(claimRow?.quarantineLotId).toBeTruthy();

    const rma = await app.request('/api/claims/settle-rma', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        claimId: loggedClaim.id,
        settledDate: today,
        outcome: 'supplier_replacement',
      }),
    });
    expect(rma.status).toBe(200);

    if (claimRow?.quarantineLotId) {
      const [qLotAfter] = await withTenantTx(appDb, orgId, (tx) =>
        tx.select().from(stockLots).where(eq(stockLots.id, claimRow.quarantineLotId as string))
      );
      expect(Number(qLotAfter?.qtyRemainingBase)).toBe(0);
    }

    /* Verify consolidated + every per-Business-Unit Trial Balance is balanced */
    const acctRes = await app.request('/api/accounting/statements?basis=accrual');
    const acctBody = (await acctRes.json()) as StatementsPayload;
    expect(acctBody.trialBalance.isBalanced).toBe(true);
    expect(acctBody.trialBalance.totalClosingDebit).toBe(acctBody.trialBalance.totalClosingCredit);
    expect(acctBody.trialBalance.totalClosingDebit).toBeGreaterThan(0);

    for (const unit of ov.businessUnits) {
      const unitRes = await app.request(`/api/accounting/statements?basis=accrual&businessUnitId=${unit.id}`);
      const unitBody = (await unitRes.json()) as StatementsPayload;
      expect(unitBody.trialBalance.isBalanced).toBe(true);
    }

    /* Verify Cash-Basis P&L recognizes collected revenue instead of zero */
    const cashRes = await app.request('/api/accounting/statements?basis=cash');
    const cashBody = (await cashRes.json()) as StatementsPayload;
    expect(cashBody.trialBalance.isBalanced).toBe(true);
    expect(cashBody.profitAndLoss.revenue).toBeGreaterThan(0);
    expect(cashBody.profitAndLoss.costOfSales).toBeGreaterThan(0);
  });
});
