import { describe, expect, it } from 'vitest';
import { createDb } from '@tallymatic/db';
import { createApp } from '../app.js';
import { todayIsoDate } from '../infra/tenant-context.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tallymatic_admin@127.0.0.1:5435/tallymatic';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tallymatic_app:tallymatic_app_dev@127.0.0.1:5435/tallymatic';

function sendJson(app: ReturnType<typeof createApp>, method: 'POST' | 'PATCH', path: string, body: unknown, idem?: string) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };

  if (idem) {
    headers['Idempotency-Key'] = idem;
  }

  return app.request(path, { method, headers, body: JSON.stringify(body) });
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Octal Parity — Multi-Invoice Receipts, Credit Offset, Labels PDF, Report PDF & GL Detail', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('allocates multi-invoice receipts & advances, offsets SC credit, and renders PDF exports & journal detail', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const { org } = await bootstrapTenantOrg(adminDb, { name: `Sales Reports Shop ${suffix}`, slug: `sr-${suffix}` });
    const ownerId = await ensureOrgOwnerUser(adminDb, org.id, `sr-owner-${suffix}@tallymatic.pk`);
    const app = createApp({
      db: appDb,
      adminDb,
      resolveSession: async () => ({
        organizationId: org.id, actorId: ownerId, actorRole: 'owner', canOverrideWarranty: true, isOrgAdmin: true,
      }),
    });

    /* Seed business unit, customer, product, and opening stock adjustment */
    expect((await sendJson(app, 'POST', '/api/masters/business-units', { code: 'GEN', name: 'General', priorityRank: 1 })).status).toBe(201);
    const cust = (await (await sendJson(app, 'POST', '/api/masters/customers', { businessName: 'Multi Inv Buyer', termDays: 15 })).json()) as { customer: { id: string } };
    const prod = (await (await sendJson(app, 'POST', '/api/masters/products', { code: `INV-${suffix.slice(-4)}`, name: 'Battery 12V', purchaseCostMajor: '2000', salePriceMajor: '3000' })).json()) as { product: { id: string } };

    const adjRes = await sendJson(app, 'POST', '/api/inventory/adjustments', {
      direction: 'in', date: today, productId: prod.product.id, qty: 10, unitCostMajor: '2000', lotCode: 'LOT-A1',
    }, `adj-${suffix}`);

    expect(adjRes.status, await adjRes.clone().text()).toBe(201);

    /* Verify stock adjustments register and printable shelf labels PDF */
    const adjListRes = await app.request('/api/inventory/adjustments');

    expect(adjListRes.status).toBe(200);
    const adjList = (await adjListRes.json()) as { adjustments: Array<{ direction: string; value: number }> };

    expect(adjList.adjustments.some((a) => a.direction === 'in' && a.value === 20000)).toBe(true);

    const lblPdfRes = await app.request('/api/inventory/labels/pdf');

    expect(lblPdfRes.status).toBe(200);
    expect(lblPdfRes.headers.get('content-type')).toContain('application/pdf');
    expect(Buffer.from(await lblPdfRes.arrayBuffer()).subarray(0, 5).toString('ascii')).toBe('%PDF-');

    /* Create 2 open sales invoices (3,000 and 6,000) */
    const si1 = (await (await sendJson(app, 'POST', '/api/sales/invoices', {
      customerId: cust.customer.id, invoiceDate: today, lines: [{ productId: prod.product.id, qty: 1, taxRatePct: 0 }],
    }, `si1-${suffix}`)).json()) as { invoiceId: string };
    const si2 = (await (await sendJson(app, 'POST', '/api/sales/invoices', {
      customerId: cust.customer.id, invoiceDate: today, lines: [{ productId: prod.product.id, qty: 2, taxRatePct: 0 }],
    }, `si2-${suffix}`)).json()) as { invoiceId: string };

    /* Record 1 receipt of 5,000 explicitly split 3,000 -> SI-1, 1,000 -> SI-2, leaving 1,000 advance */
    const recRes = await sendJson(app, 'POST', '/api/sales/tranches', {
      customerId: cust.customer.id,
      paymentDate: today,
      amountMajor: '5000',
      paymentMode: 'cash',
      bankAccountCode: '230901',
      allocationMode: 'pro_rata',
      invoiceAllocations: [
        { invoiceId: si1.invoiceId, amountMajor: '3000' },
        { invoiceId: si2.invoiceId, amountMajor: '1000' },
      ],
    }, `sr-multi-${suffix}`);

    expect(recRes.status, await recRes.clone().text()).toBe(201);
    const recBody = (await recRes.json()) as { receiptId: string };

    /* Apply the remaining 1,000 advance to SI-2 via /allocate */
    const allocRes = await sendJson(app, 'POST', `/api/sales/receipts/${recBody.receiptId}/allocate`, {
      allocationDate: today,
      allocationMode: 'pro_rata',
    }, `alloc-${suffix}`);

    expect(allocRes.status, await allocRes.clone().text()).toBe(201);
    const allocBody = (await allocRes.json()) as { allocation: { appliedAmount: number; remainingAdvance: number } };

    expect(allocBody.allocation.appliedAmount).toBe(1000);
    expect(allocBody.allocation.remainingAdvance).toBe(0);

    /* Issue SC against paid SI-1 (3,000 unapplied credit), then offset 2,000 onto SI-2 */
    const scRes = await sendJson(app, 'POST', '/api/sales/credits', {
      invoiceId: si1.invoiceId, creditDate: today, restockType: 'good_stock',
      lines: [{ productId: prod.product.id, qty: 1 }],
    }, `sc-off-${suffix}`);

    expect(scRes.status, await scRes.clone().text()).toBe(201);
    const scId = ((await scRes.json()) as { credit: { id: string } }).credit.id;

    const offsetRes = await sendJson(app, 'POST', `/api/sales/credits/${scId}/offset`, {
      offsetDate: today, targetInvoiceId: si2.invoiceId, amountMajor: '2000',
    }, `off-sc-${suffix}`);

    expect(offsetRes.status, await offsetRes.clone().text()).toBe(201);
    const offBody = (await offsetRes.json()) as { offset: { appliedAmount: number; invoiceBalanceDue: number; remainingCredit: number } };

    expect(offBody.offset.appliedAmount).toBe(2000);
    expect(offBody.offset.invoiceBalanceDue).toBe(2000);
    expect(offBody.offset.remainingCredit).toBe(1000);

    /* Verify Journal Detail endpoint, Report PDF Export, Dashboard last_month, and balanced Trial Balance */
    const journals = (await (await app.request('/api/accounting/journals')).json()) as { journals: Array<{ id: string }> };
    const firstJId = journals.journals[0]?.id ?? '';
    const detailRes = await app.request(`/api/accounting/journals/${firstJId}`);

    expect(detailRes.status).toBe(200);
    const detail = (await detailRes.json()) as { lines: Array<{ debit: number; credit: number }> };

    expect(detail.lines.length).toBeGreaterThanOrEqual(2);

    const pdfReportRes = await sendJson(app, 'POST', '/api/reports/export', {
      engineId: 'sales_register', presetName: 'Sales Invoice List', basis: 'accrual', format: 'pdf',
    });

    expect(pdfReportRes.status).toBe(200);
    expect(pdfReportRes.headers.get('content-type')).toContain('application/pdf');
    expect(Buffer.from(await pdfReportRes.arrayBuffer()).subarray(0, 5).toString('ascii')).toBe('%PDF-');

    const dashLastMonth = await app.request('/api/dashboard/overview?role=executive&period=last_month&months=18');

    expect(dashLastMonth.status).toBe(200);
    const dashData = (await dashLastMonth.json()) as { cashFlowSeries: unknown[]; kpis: { trialBalanceBalanced: boolean } };

    expect(dashData.cashFlowSeries).toHaveLength(18);
    expect(dashData.kpis.trialBalanceBalanced).toBe(true);
  });
});
