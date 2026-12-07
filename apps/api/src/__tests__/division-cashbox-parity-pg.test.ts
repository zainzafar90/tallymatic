import { describe, expect, it } from 'vitest';
import { createDb } from '@tallymatic/db';
import { createApp } from '../app.js';
import { ensureDemoShopSeeded } from '../modules/tenant/seed-demo-shop.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tallymatic_admin@127.0.0.1:5435/tallymatic';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tallymatic_app:tallymatic_app_dev@127.0.0.1:5435/tallymatic';

function req(app: ReturnType<typeof createApp>, method: 'GET' | 'POST', path: string, body?: unknown, headers?: Record<string, string>) {
  return app.request(path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(headers ?? {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Division Cashbox Cross-Offset Parity & Public Portal Hardening', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('keeps Dashboard, Khata GL, and Business Unit Settlement collected cash equal to actual receipts after late-claim cross-offset clearing', async () => {
    const suffix = `${Date.now().toString().slice(-6)}dc`;
    const seeded = await ensureDemoShopSeeded(adminDb, appDb, `dc-${suffix}`);
    const app = createApp({
      db: appDb,
      adminDb,
      resolveSession: async () => ({
        organizationId: seeded.orgId,
        actorId: seeded.ownerUserId,
        actorRole: 'owner',
        canOverrideWarranty: true,
        isOrgAdmin: true,
      }),
    });

    const khataBefore = (await (await req(app, 'GET', '/api/khata/overview')).json()) as {
      customers: Array<{
        id: string;
        accountNumber: string;
        liveKhataToken: string | null;
        invoices: Array<{ id: string; status: string; invoiceDate: string; lines: Array<{ id: string; businessUnitName: string }> }>;
      }>;
    };
    const bismillah = khataBefore.customers.find((c) => c.accountNumber === 'CUS-1001');
    const combinedSi = bismillah?.invoices[0];
    const accLine = combinedSi?.lines.find((l) => l.businessUnitName === 'Accessories');

    expect(bismillah).toBeDefined();
    expect(combinedSi).toBeDefined();
    expect(accLine).toBeDefined();

    /* Log late claim on Accessories (2,000 > 1,333.33 remaining -> 666.67 cross-offset clearing) */
    const clmRes = await req(app, 'POST', '/api/claims', {
      customerId: bismillah?.id,
      invoiceId: combinedSi?.id,
      invoiceLineId: accLine?.id,
      claimDate: combinedSi?.invoiceDate,
      qty: 1,
      resolution: 'invoice_credit',
      approvedAmountMajor: '2000',
      surplusMode: 'cross_offset_with_clearing',
      managerOverrideExpired: true,
      reason: 'Late cross-offset clearing cashbox parity check',
    }, { 'Idempotency-Key': `dc-clm-${suffix}` });

    expect(clmRes.status, await clmRes.clone().text()).toBe(201);

    const dash = (await (await req(app, 'GET', '/api/dashboard/overview?role=executive&period=fy&months=6')).json()) as {
      unitSummary: Array<{ code: string; collected: number; receivable: number }>;
    };
    const khataAfter = (await (await req(app, 'GET', '/api/khata/overview')).json()) as {
      businessUnits: Array<{ code: string; cashCollected: number; openReceivable: number }>;
    };
    const buReport = (await (await req(app, 'POST', '/api/reports/run', { engineId: 'business_unit_settlement', basis: 'accrual' })).json()) as {
      report: { rows: Array<{ code: string; collected: number; clearingDue: number }> };
    };

    const sumCollected = (vals: number[]) => Math.round(vals.reduce((a, v) => a + v, 0) * 100) / 100;

    expect(sumCollected(dash.unitSummary.map((u) => u.collected))).toBe(5000);
    expect(sumCollected(khataAfter.businessUnits.map((u) => u.cashCollected))).toBe(5000);
    expect(sumCollected(buReport.report.rows.map((r) => r.collected))).toBe(5000);

    for (const u of dash.unitSummary) {
      const kUnit = khataAfter.businessUnits.find((k) => k.code === u.code);
      const rUnit = buReport.report.rows.find((r) => r.code === u.code);

      expect(u.collected).toBe(kUnit?.cashCollected);
      expect(u.collected).toBe(rUnit?.collected);
    }

    /* Clearing reflects exact partner settlement (sum = 5,000 till) without inflating collected cash */
    const accReportRow = buReport.report.rows.find((r) => r.code === 'ACC');
    const batReportRow = buReport.report.rows.find((r) => r.code === 'BAT');
    const pnlReportRow = buReport.report.rows.find((r) => r.code === 'PNL');

    expect(accReportRow?.clearingDue).toBe(0);
    expect(batReportRow?.clearingDue).toBe(1923.08);
    expect(pnlReportRow?.clearingDue).toBe(3076.92);
    expect(sumCollected(buReport.report.rows.map((r) => r.clearingDue))).toBe(5000);

    /* Public Khata hides voided invoices and rate-limits unauthenticated notify-payment POST */
    const alMadina = khataBefore.customers.find((c) => c.accountNumber === 'CUS-1002');
    const alMadinaSi = alMadina?.invoices[0];
    const voidRes = await req(app, 'POST', `/api/sales/invoices/${alMadinaSi?.id}/void`, { reason: 'Customer cancelled order' });

    expect(voidRes.status).toBe(200);
    const pubAlMadina = (await (await app.request(`/api/public/khata/${alMadina?.liveKhataToken}`)).json()) as {
      party: { invoices: Array<{ id: string }> };
    };

    expect(pubAlMadina.party.invoices.some((i) => i.id === alMadinaSi?.id)).toBe(false);

    /* Rate-limit triggers 429 on 11th POST notify-payment from same IP */
    let got429 = false;

    for (let i = 0; i < 12; i++) {
      const r = await app.request(`/api/public/khata/${bismillah?.liveKhataToken}/notify-payment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-real-ip': '203.0.113.77' },
        body: JSON.stringify({ amountMajor: '100', paymentMode: 'bank_transfer', referenceNo: `REF-${i}` }),
      });

      if (r.status === 429) {
        got429 = true;
        break;
      }
    }

    expect(got429).toBe(true);
  });
});
