import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb, priceLists } from '@tallymatic/db';
import { createApp } from '../app.js';
import { ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';
import { ensureDemoShopSeeded } from '../modules/tenant/seed-demo-shop.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tallymatic_admin@127.0.0.1:5435/tallymatic';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tallymatic_app:tallymatic_app_dev@127.0.0.1:5435/tallymatic';

describe.skipIf(!process.env.RUN_PG_TESTS)('Smart Settings, Price Lists & Security Regressions', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('closes all Wave 5 security, RBAC, price-list, PO-expense, cashflow-transfer, and dashboard period gaps', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const { orgId } = await ensureDemoShopSeeded(adminDb, appDb, `w5-hard-${suffix}`);
    const ownerId = await ensureOrgOwnerUser(adminDb, orgId, `w5-hard-${suffix}@tallymatic.pk`);
    const app = createApp({
      db: appDb,
      adminDb,
      resolveSession: async () => ({
        organizationId: orgId,
        actorId: ownerId,
        actorRole: 'owner',
        canOverrideWarranty: true,
        isOrgAdmin: true,
      }),
    });

    /* 1. Dashboard period=all succeeds and returns TopPartyRow fields */
    const allDash = await app.request('/api/dashboard/overview?role=executive&period=all&months=6');
    expect(allDash.status).toBe(200);
    const dashBody = (await allDash.json()) as {
      period: string;
      topCustomers: Array<{ partyId: string; openCount: number; balanceDue: number }>;
      cashFlowSeries: Array<{ month: string; cashIn: number; cashOut: number }>;
    };
    expect(dashBody.period).toBe('all');
    expect(dashBody.topCustomers[0]?.partyId).toBeTruthy();
    expect(typeof dashBody.topCustomers[0]?.balanceDue).toBe('number');

    /* 2. Smart Settings accepts canonical a4_en default template */
    const tplRes = await app.request('/api/settings/smart', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ preferences: { defaultInvoiceTemplate: 'a4_en' } }),
    });
    expect(tplRes.status).toBe(200);
    const tplData = (await tplRes.json()) as { settings: { preferences: { defaultInvoiceTemplate: string } } };
    expect(tplData.settings.preferences.defaultInvoiceTemplate).toBe('a4_en');

    /* 3. Supplier Bill expenseLines rejects Cash/Bank, Capital, and Revenue accounts */
    const pOv = (await (await app.request('/api/purchases/overview')).json()) as {
      suppliers: Array<{ id: string }>;
      products: Array<{ id: string }>;
    };
    const sup = pOv.suppliers[0];
    const prod = pOv.products[0];

    if (!sup || !prod) {
      throw new Error('Expected seeded supplier and product');
    }

    const today = new Date().toISOString().slice(0, 10);

    for (const forbiddenCode of ['230901', '310101', '410101']) {
      const badExp = await app.request('/api/purchases/bills', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `bad-exp-${forbiddenCode}-${suffix}` },
        body: JSON.stringify({
          supplierId: sup.id,
          billDate: today,
          lines: [],
          expenseLines: [{ accountCode: forbiddenCode, description: 'Forgery attempt', amountMajor: 5000, taxRatePct: 0 }],
        }),
      });
      expect(badExp.status).toBe(400);
    }

    /* 4. Expense-only bill linked to an approved PO returns 400 (not 409 InvalidTransitionError) */
    const poRes = await app.request('/api/purchases/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `po-exp-${suffix}` },
      body: JSON.stringify({ supplierId: sup.id, orderDate: today, lines: [{ productId: prod.id, qty: 2, unitCostMajor: 500 }] }),
    });
    expect(poRes.status).toBe(201);
    const poData = (await poRes.json()) as { purchaseOrder: { id: string } };
    const expPoBill = await app.request('/api/purchases/bills', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `vi-exp-po-${suffix}` },
      body: JSON.stringify({
        supplierId: sup.id,
        sourcePoId: poData.purchaseOrder.id,
        billDate: today,
        lines: [],
        expenseLines: [{ accountCode: '710101', description: 'Freight only', amountMajor: 300, taxRatePct: 0 }],
      }),
    });
    expect(expPoBill.status).toBe(400);

    /* 5. Price List rejects zero rate and ignores inactive price lists on SI */
    const reg = (await (await app.request('/api/sales/invoices')).json()) as {
      customers: Array<{ id: string; termDays: number }>;
      products: Array<{ id: string; salePrice: number }>;
    };
    const cust = reg.customers[0];
    const saleProd = reg.products[0];

    if (!cust || !saleProd) {
      throw new Error('Expected seeded customer and product');
    }

    const plCreate = await app.request('/api/inventory/price-lists', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Inactive Guard Tier' }),
    });
    const plId = ((await plCreate.json()) as { priceList: { id: string } }).priceList.id;

    const zeroRateRes = await app.request(`/api/inventory/price-lists/${plId}/rates`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: [{ productId: saleProd.id, customPriceMajor: 0, overrideDiscounts: true }] }),
    });
    expect(zeroRateRes.status).toBe(400);

    await app.request(`/api/inventory/price-lists/${plId}/rates`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: [{ productId: saleProd.id, customPriceMajor: 100, overrideDiscounts: true }] }),
    });
    await app.request(`/api/inventory/price-lists/${plId}/customers`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ customerIds: [cust.id] }),
    });
    await adminDb.update(priceLists).set({ status: 'inactive' }).where(eq(priceLists.id, plId));

    const siRes = await app.request('/api/sales/invoices', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `si-inact-${suffix}` },
      body: JSON.stringify({ customerId: cust.id, invoiceDate: today, lines: [{ productId: saleProd.id, qty: 1 }] }),
    });
    expect(siRes.status).toBe(201);
    const siBody = (await siRes.json()) as { invoiceId: string };
    const det = (await (await app.request(`/api/sales/invoices/${siBody.invoiceId}/detail`)).json()) as {
      invoice: { dueDate: string };
      lines: Array<{ unitPrice: number }>;
    };
    expect(det.lines[0]?.unitPrice).toBe(saleProd.salePrice);

    /* 6. Internal bank-to-bank transfer nets to 0 on Dashboard cashFlowSeries */
    const curMonth = today.slice(0, 7);
    const beforePt = dashBody.cashFlowSeries.find((p) => p.month === curMonth);
    const xferRes = await app.request('/api/banking/transfers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `xfer-cf-${suffix}` },
      body: JSON.stringify({
        transferDate: today,
        fromAccountCode: '230901',
        toAccountCode: '230902',
        amountMajor: 25000,
        reference: 'Internal bank deposit',
      }),
    });
    expect(xferRes.status).toBe(201);

    const afterDash = (await (await app.request('/api/dashboard/overview?role=executive&period=all&months=6')).json()) as {
      cashFlowSeries: Array<{ month: string; cashIn: number; cashOut: number }>;
    };
    const afterPt = afterDash.cashFlowSeries.find((p) => p.month === curMonth);
    expect(afterPt?.cashIn).toBe(beforePt?.cashIn);
    expect(afterPt?.cashOut).toBe(beforePt?.cashOut);
  });
});
