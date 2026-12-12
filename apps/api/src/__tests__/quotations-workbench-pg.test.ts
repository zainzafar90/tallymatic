import { eq } from 'drizzle-orm';
import { shop, today as todayDate } from './workflow-shop.fixture.js';
import { describe, expect, it } from 'vitest';
import { createDb, customers, journalEntries, products, salesOrders, suppliers, withTenantTx } from '@tezaccount/db';
import { createApp } from '../app.js';
import { todayIsoDate, type AuthenticatedContext } from '../infra/tenant-context.js';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';
import { ensureDemoShopSeeded } from '../modules/tenant/seed-demo-shop.js';
import { sendReq, verifyOrgSwitcherFlow, verifyQuotationPdfFormats } from './quotations-workbench-pg.helper.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tezaccount_admin@127.0.0.1:5435/tezaccount';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tezaccount_app:tezaccount_app_dev@127.0.0.1:5435/tezaccount';
const AUTH_URL = process.env.DATABASE_AUTH_URL ?? 'postgresql://tezaccount_auth:tezaccount_auth_dev@127.0.0.1:5435/tezaccount';

describe.skipIf(!process.env.RUN_PG_TESTS)('Quotation Workbench, Cost Insight RBAC, Void Reopen & Org Switcher', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('rejects a foreign-currency Quotation without creating a base-currency Invoice', async () => {
    const { orgId, customerId, line, request } = await shop();
    const quote = await request('sales/pipeline', { customerId, docDate: todayDate, lines: [line], docType: 'SQ' });
    const { document } = await quote.json() as { document: { id: string } };

    await withTenantTx(appDb, orgId, tx => tx.update(salesOrders).set({ currencyCode: 'USD' }).where(eq(salesOrders.id, document.id)));

    const result = await request('sales/quotes/' + document.id + '/approve', { invoiceDate: todayDate });

    expect(result.status).toBe(400);
    expect(await result.text()).toContain('FOREIGN_SALES_UNSUPPORTED');
  });

  it('verifies quotation lifecycle, concurrent approve, void reopen, cost insight privacy, PDF formats & org switcher', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const { orgId } = await ensureDemoShopSeeded(adminDb, appDb, `qw-${suffix}`);
    const ownerId = await ensureOrgOwnerUser(adminDb, orgId, `qw-${suffix}@tezaccount.pk`);

    let sessionCtx: AuthenticatedContext = {
      organizationId: orgId,
      actorId: ownerId,
      actorRole: 'owner',
      canOverrideWarranty: true,
      isOrgAdmin: true,
      hideCostAndMargin: false,
    };
    const app = createApp({ db: appDb, adminDb, resolveSession: async () => sessionCtx });

    const [[cust], [prod], [sup]] = await withTenantTx(appDb, orgId, (tx) =>
      Promise.all([tx.select().from(customers).limit(1), tx.select().from(products).limit(1), tx.select().from(suppliers).limit(1)])
    );

    expect(cust && prod && sup).toBeTruthy();
    const customerId = cust?.id ?? '';
    const productId = prod?.id ?? '';
    const supplierId = sup?.id ?? '';

    /* 1. Post VI supplier bill and assert Cost Insight (200 owner vs 403 masked clerk) */
    const viRes = await sendReq(
      app,
      'POST',
      '/api/purchases/bills',
      { supplierId, billDate: today, lines: [{ productId, qty: 12, unitCostMajor: '650', taxRatePct: 0 }] },
      { 'Idempotency-Key': `qw-vi-${suffix}` }
    );

    expect(viRes.status, await viRes.clone().text()).toBe(201);
    const viJson = (await viRes.json()) as { bill: { billNumber: string } };

    const insightRes = await app.request(`/api/inventory/products/${productId}/cost-insight`);

    expect(insightRes.status).toBe(200);
    const insightJson = (await insightRes.json()) as {
      avgCostOnHand: number | null;
      lastPurchase: { billNumber: string; qtyPurchased: number; unitPurchaseRate: number; landedCostPerUnit: number } | null;
    };

    expect(insightJson.lastPurchase?.billNumber).toBe(viJson.bill.billNumber);
    expect(insightJson.lastPurchase?.qtyPurchased).toBe(12);
    expect(insightJson.lastPurchase?.unitPurchaseRate).toBe(650);
    expect(insightJson.avgCostOnHand).toBeTypeOf('number');

    sessionCtx = {
      ...sessionCtx,
      actorRole: 'clerk',
      isOrgAdmin: false,
      hideCostAndMargin: true,
      permissions: { sales_quotations: ['view'], sales_invoices: ['view'] },
    };
    expect((await app.request(`/api/inventory/products/${productId}/cost-insight`)).status).toBe(403);

    sessionCtx = {
      organizationId: orgId,
      actorId: ownerId,
      actorRole: 'owner',
      canOverrideWarranty: true,
      isOrgAdmin: true,
      hideCostAndMargin: false,
    };

    /* 2. Quotation create (in_progress, zero GL impact), edit (version + 1, 0-rate sample line), stale version 409, reject & reopen */
    const glBefore = await withTenantTx(appDb, orgId, (tx) => tx.select({ id: journalEntries.id }).from(journalEntries));
    const sqRes = await sendReq(
      app,
      'POST',
      '/api/sales/pipeline',
      {
        docType: 'SQ',
        customerId,
        docDate: today,
        reference: 'SHIKARPUR',
        lines: [{ productId, qty: 2, unitPriceMajor: 950, itemDiscountPct: 0, taxPct: 0 }],
      },
      { 'Idempotency-Key': `qw-sq-${suffix}` }
    );

    expect(sqRes.status, await sqRes.clone().text()).toBe(201);
    const sqDoc = ((await sqRes.json()) as { document: { id: string; docNumber: string; status: string; version: number } }).document;

    expect(sqDoc.status).toBe('in_progress');
    expect(sqDoc.version).toBe(1);
    const glAfterSq = await withTenantTx(appDb, orgId, (tx) => tx.select({ id: journalEntries.id }).from(journalEntries));

    expect(glAfterSq.length).toBe(glBefore.length);

    const editRes = await sendReq(app, 'PATCH', `/api/sales/quotes/${sqDoc.id}`, {
      expectedVersion: 1,
      customerId,
      docDate: today,
      reference: 'SUKKUR',
      lines: [
        { productId, qty: 3, unitPriceMajor: 980, discountPct: 0, taxRatePct: 0 },
        { productId, qty: 1, unitPriceMajor: 0, discountPct: 0, taxRatePct: 0 },
      ],
    });

    expect(editRes.status, await editRes.clone().text()).toBe(200);
    const editJson = (await editRes.json()) as { quotation: { version: number; reference: string; status: string } };

    expect(editJson.quotation.version).toBe(2);
    expect(editJson.quotation.reference).toBe('SUKKUR');

    expect((await sendReq(app, 'PATCH', `/api/sales/quotes/${sqDoc.id}`, {
      expectedVersion: 1, customerId, docDate: today, lines: [{ productId, qty: 1, unitPriceMajor: 900 }],
    })).status).toBe(409);

    expect((await sendReq(app, 'POST', `/api/sales/quotes/${sqDoc.id}/reject`)).status).toBe(200);
    expect((await sendReq(app, 'PATCH', `/api/sales/quotes/${sqDoc.id}`, {
      expectedVersion: 3, customerId, docDate: today, lines: [{ productId, qty: 1, unitPriceMajor: 900 }],
    })).status).toBe(409);
    expect((await sendReq(app, 'POST', `/api/sales/quotes/${sqDoc.id}/reopen`)).status).toBe(200);

    await verifyQuotationPdfFormats(app, sqDoc.id);

    /* 3. Concurrent double-approve race (one 201, one 409), idempotent replay, edit after invoiced 409 */
    const [raceA, raceB] = await Promise.all([
      sendReq(app, 'POST', `/api/sales/quotes/${sqDoc.id}/approve`, { expectedVersion: 4, invoiceDate: today }, { 'Idempotency-Key': `qw-app-a-${suffix}` }),
      sendReq(app, 'POST', `/api/sales/quotes/${sqDoc.id}/approve`, { expectedVersion: 4, invoiceDate: today }, { 'Idempotency-Key': `qw-app-b-${suffix}` }),
    ]);

    expect([raceA.status, raceB.status].sort()).toEqual([201, 409]);
    const winnerRes = raceA.status === 201 ? raceA : raceB;
    const winnerJson = (await winnerRes.json()) as { invoice: { id: string; invoiceNumber: string } };
    const replayRes = await sendReq(
      app,
      'POST',
      `/api/sales/quotes/${sqDoc.id}/approve`,
      { expectedVersion: 4, invoiceDate: today },
      { 'Idempotency-Key': raceA.status === 201 ? `qw-app-a-${suffix}` : `qw-app-b-${suffix}` }
    );

    expect(replayRes.status).toBe(201);
    expect(((await replayRes.json()) as { invoice: { id: string } }).invoice.id).toBe(winnerJson.invoice.id);
    expect((await sendReq(app, 'PATCH', `/api/sales/quotes/${sqDoc.id}`, {
      expectedVersion: 5, customerId, docDate: today, lines: [{ productId, qty: 1, unitPriceMajor: 900 }],
    })).status).toBe(409);

    /* 4. Voiding invoice reopens SQ -> in_progress -> re-approve with inline receipt succeeds */
    expect((await sendReq(app, 'POST', `/api/sales/invoices/${winnerJson.invoice.id}/void`, { voidDate: today, reason: 'Price correction' }, { 'Idempotency-Key': `qw-void-${suffix}` })).status).toBe(200);
    const detailAfterVoid = (await (await app.request(`/api/sales/quotes/${sqDoc.id}`)).json()) as { quotation: { status: string; version: number } };

    expect(detailAfterVoid.quotation.status).toBe('in_progress');
    expect(detailAfterVoid.quotation.version).toBe(6);

    const reApprove = await sendReq(
      app,
      'POST',
      `/api/sales/quotes/${sqDoc.id}/approve`,
      { expectedVersion: 6, invoiceDate: today, inlineReceipt: { amountMajor: '500', paymentMode: 'cash', bankAccountCode: NOMINAL_CODES.CASH_ON_HAND } },
      { 'Idempotency-Key': `qw-reapp-${suffix}` }
    );

    expect(reApprove.status, await reApprove.clone().text()).toBe(201);
    const reInv = ((await reApprove.json()) as { invoice: { id: string; balanceDue: number; total: number } }).invoice;

    expect(reInv.total - reInv.balanceDue).toBeCloseTo(500, 1);

    /* 5. Sales invoices register filters + reference + daysPastDue */
    const regJson = (await (await app.request(`/api/sales/invoices?customerId=${customerId}&dateFrom=${today}&dateTo=${today}`)).json()) as {
      invoices: Array<{ id: string; reference: string; daysPastDue: number | null }>;
    };
    const matched = regJson.invoices.find((i) => i.id === reInv.id);

    expect(matched?.reference).toBe('SUKKUR');
    expect(matched).toHaveProperty('daysPastDue');

    /* 6. Multi-organization switcher & revoked membership fallback */
    await verifyOrgSwitcherFlow(adminDb, appDb, AUTH_URL, suffix);
  });
});
