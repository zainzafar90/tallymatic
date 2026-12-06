import { describe, expect, it } from 'vitest';
import { createDb } from '@tallymatic/db';
import { createApp } from '../app.js';
import { ensureDemoShopSeeded } from '../modules/tenant/seed-demo-shop.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tallymatic_admin@127.0.0.1:5435/tallymatic';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tallymatic_app:tallymatic_app_dev@127.0.0.1:5435/tallymatic';

interface OverviewPayload {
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

describe.skipIf(!process.env.RUN_PG_TESTS)('Hono OpenAPI + PostgreSQL 17 End-to-End Workflow', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('serves health, OpenAPI 3.1, reports catalog, and executes 15k -> 5k -> 7k -> 4k claim -> RMA -> Balanced SQL TB', async () => {
    const slug = `e2e-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const { orgId } = await ensureDemoShopSeeded(adminDb, appDb, slug);
    const app = createApp({ db: appDb, adminDb, defaultOrgId: orgId });

    const health = await app.request('/api/health');
    expect(health.status).toBe(200);
    const healthBody = (await health.json()) as { ok: boolean; fiscalMode: string };
    expect(healthBody.ok).toBe(true);
    expect(healthBody.fiscalMode).toBe('off');

    const openapi = await app.request('/api/openapi.json');
    expect(openapi.status).toBe(200);
    const spec = (await openapi.json()) as { openapi: string; paths: Record<string, unknown> };
    expect(spec.openapi).toBe('3.1.0');
    expect(spec.paths['/api/sales/tranches']).toBeDefined();

    const catalog = await app.request('/api/reports/catalog');
    const catBody = (await catalog.json()) as { totalEngines: number; totalPresets: number };
    expect(catBody.totalEngines).toBeGreaterThanOrEqual(22);
    expect(catBody.totalPresets).toBeGreaterThanOrEqual(400);

    const ovRes = await app.request('/api/khata/overview');
    const ov = (await ovRes.json()) as OverviewPayload;
    const bismillah = ov.customers.find((c) => c.businessName.includes('Bismillah'))!;
    const inv1 = bismillah.invoices[0]!;
    expect(inv1.balanceDue).toBe(10000);

    const pubRes = await app.request(`/api/public/khata/${bismillah.liveKhataToken}`);
    expect(pubRes.status).toBe(200);

    const t2 = await app.request('/api/sales/tranches', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customerId: bismillah.id,
        invoiceId: inv1.id,
        paymentDate: '2026-12-06',
        amountMajor: 7000,
        allocationMode: 'pro_rata',
      }),
    });
    expect(t2.status).toBe(201);

    const panelLine = inv1.lines.find((line) => line.businessUnitName === 'Panels')!;
    const clm = await app.request('/api/claims', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customerId: bismillah.id,
        invoiceId: inv1.id,
        invoiceLineId: panelLine.id,
        claimDate: '2026-12-06',
        qty: 1,
        resolution: 'invoice_credit',
        approvedAmountMajor: 4000,
        surplusMode: 'cross_offset_with_clearing',
        reason: 'Touch screen unresponsive under warranty',
      }),
    });
    expect(clm.status).toBe(201);

    const swRes = await app.request('/api/inventory/shelf-warranty');
    const sw = (await swRes.json()) as ShelfPayload;
    const loggedClaim = sw.claims[0]!;
    expect(loggedClaim.supplierRmaStatus).toBe('open_with_supplier');
    expect(loggedClaim.interUnitClearings).toHaveLength(2);
    const totalClearing = loggedClaim.interUnitClearings.reduce((s, c) => s + c.amount, 0);
    expect(totalClearing).toBe(1400);

    const rma = await app.request('/api/claims/settle-rma', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        claimId: loggedClaim.id,
        settledDate: '2026-12-06',
        outcome: 'supplier_replacement',
      }),
    });
    expect(rma.status).toBe(200);

    const acctRes = await app.request('/api/accounting/statements?basis=accrual');
    const acctBody = (await acctRes.json()) as {
      trialBalance: { isBalanced: boolean; totalClosingDebit: number; totalClosingCredit: number };
    };
    expect(acctBody.trialBalance.isBalanced).toBe(true);
    expect(acctBody.trialBalance.totalClosingDebit).toBe(acctBody.trialBalance.totalClosingCredit);
    expect(acctBody.trialBalance.totalClosingDebit).toBeGreaterThan(0);
  });
});
