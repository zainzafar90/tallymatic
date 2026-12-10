import { describe, expect, it } from 'vitest';
import { createDb } from '@tezaccount/db';
import { createApp } from '../app.js';
import { ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';
import { ensureDemoShopSeeded } from '../modules/tenant/seed-demo-shop.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tezaccount_admin@127.0.0.1:5435/tezaccount';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tezaccount_app:tezaccount_app_dev@127.0.0.1:5435/tezaccount';

describe.skipIf(!process.env.RUN_PG_TESTS)('Smart Settings, Price Lists, Dual Supplier Bills, Sales Register & Graphs', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('persists Smart Settings & favourites, applies Wholesale Price Lists on SI, posts dual-grid VI, and serves Dashboard series', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const { orgId } = await ensureDemoShopSeeded(adminDb, appDb, `w5-erp-${suffix}`);
    const ownerId = await ensureOrgOwnerUser(adminDb, orgId, `w5-erp-${suffix}@tezaccount.pk`);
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

    /* 1. Smart Settings defaults, module toggle, and report favourite toggle */
    const s0 = (await (await app.request('/api/settings/smart')).json()) as {
      modules: { pos: boolean; projects: boolean; divisions: boolean };
      preferences: { defaultInvoiceTemplate: string };
      favouriteReports: string[];
    };
    expect(s0.modules.pos).toBe(false);
    expect(s0.modules).toMatchObject({ divisions: true, quotations: true, orders: true, purchaseOrders: true, pdc: true });
    expect(s0.preferences.defaultInvoiceTemplate).toBe('mini');
    expect(s0.favouriteReports.length).toBeGreaterThan(0);

    const putSmart = await app.request('/api/settings/smart', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ modules: { pos: true, projects: true }, preferences: { defaultInvoiceTemplate: 'urdu' } }),
    });
    expect(putSmart.status).toBe(200);
    const s1 = (await putSmart.json()) as {
      settings: { modules: { pos: boolean; projects: boolean }; preferences: { defaultInvoiceTemplate: string } };
    };
    expect(s1.settings.modules).toMatchObject({ pos: true, projects: true });
    expect(s1.settings.preferences.defaultInvoiceTemplate).toBe('urdu');

    /* Second partial PUT must preserve previously toggled flags instead of resetting Zod defaults */
    const putSmart2 = await app.request('/api/settings/smart', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ modules: { chequePrinting: false }, preferences: { roundOffSales: true } }),
    });
    expect(putSmart2.status).toBe(200);
    const s2 = (await putSmart2.json()) as {
      settings: { modules: { pos: boolean; projects: boolean; chequePrinting: boolean }; preferences: { defaultInvoiceTemplate: string; roundOffSales: boolean } };
    };
    expect(s2.settings.modules).toMatchObject({ pos: true, projects: true, chequePrinting: false });
    expect(s2.settings.preferences).toMatchObject({ defaultInvoiceTemplate: 'urdu', roundOffSales: true });

    const favRes = await app.request('/api/settings/smart/favourites/toggle', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reportKey: 'sales_register:Daily Cash Sales' }),
    });
    expect(favRes.status).toBe(200);
    const favData = (await favRes.json()) as { favouriteReports: string[] };
    expect(favData.favouriteReports).toContain('sales_register:Daily Cash Sales');

    /* 2. Sales Register lookup & Wholesale Price List creation + auto-pricing on SI */
    const reg0 = (await (await app.request('/api/sales/invoices')).json()) as {
      customers: Array<{ id: string; name: string }>;
      products: Array<{ id: string; code: string; salePrice: number }>;
      invoices: Array<{ id: string; invoiceNumber: string }>;
    };
    const cust = reg0.customers[0];
    const prod = reg0.products[0];
    if (!cust || !prod) {
      throw new Error('Expected seeded customer and product');
    }

    const plCreate = await app.request('/api/inventory/price-lists', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Whole Sale AME', currencyCode: 'PKR', isDefaultWholesale: true }),
    });
    expect(plCreate.status).toBe(201);
    const plBody = (await plCreate.json()) as { priceList: { id: string } };
    const plId = plBody.priceList.id;

    const customRate = 1234.5;
    const rateRes = await app.request(`/api/inventory/price-lists/${plId}/rates`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: [{ productId: prod.id, customPriceMajor: customRate, overrideDiscounts: true }] }),
    });
    expect(rateRes.status).toBe(200);

    const assignRes = await app.request(`/api/inventory/price-lists/${plId}/customers`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ customerIds: [cust.id] }),
    });
    expect(assignRes.status).toBe(200);

    const csvRes = await app.request(`/api/inventory/price-lists/${plId}/export.csv`);
    expect(csvRes.status).toBe(200);
    expect(await csvRes.text()).toContain('1234.5');

    /* Create SI omitting explicit unitPrice -> auto-applies Wholesale Price List rate (1234.5) & suppresses discounts */
    const today = new Date().toISOString().slice(0, 10);
    const siRes = await app.request('/api/sales/invoices', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `w5-si-${suffix}` },
      body: JSON.stringify({
        customerId: cust.id,
        invoiceDate: today,
        lines: [{ productId: prod.id, qty: 2 }],
      }),
    });
    expect(siRes.status).toBe(201);
    const siData = (await siRes.json()) as { invoiceId: string; invoiceNumber: string };

    /* 3. Printable Invoice Detail (lines, slices, GL journal lines, FIFO consumptions) */
    const detRes = await app.request(`/api/sales/invoices/${siData.invoiceId}/detail`);
    expect(detRes.status).toBe(200);
    const det = (await detRes.json()) as {
      invoice: { total: number; discount: number };
      lines: Array<{ unitPrice: number }>;
      journalLines: Array<{ debit: number; credit: number }>;
      fifoConsumptions: Array<{ qtyConsumed: number }>;
    };
    expect(det.invoice.total).toBe(2469);
    expect(det.invoice.discount).toBe(0);
    expect(det.lines[0]?.unitPrice).toBe(1234.5);
    const drSum = det.journalLines.reduce((acc, l) => acc + l.debit, 0);
    const crSum = det.journalLines.reduce((acc, l) => acc + l.credit, 0);
    expect(Math.round(drSum * 100)).toBe(Math.round(crSum * 100));
    expect(det.fifoConsumptions.length).toBeGreaterThan(0);

    /* 4. Batch Invoice creation */
    const batchRes = await app.request('/api/sales/invoices/batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `w5-batch-${suffix}` },
      body: JSON.stringify({
        invoices: [
          { customerId: cust.id, invoiceDate: today, lines: [{ productId: prod.id, qty: 1 }] },
          { customerId: cust.id, invoiceDate: today, lines: [{ productId: prod.id, qty: 1 }] },
        ],
      }),
    });
    expect(batchRes.status).toBe(201);
    const batchData = (await batchRes.json()) as { count: number };
    expect(batchData.count).toBe(2);

    /* 5. Dual-Grid Supplier Bill (Products + Expenses) + Expense-only Supplier Bill */
    const pOv = (await (await app.request('/api/purchases/overview')).json()) as {
      suppliers: Array<{ id: string }>;
      products: Array<{ id: string }>;
    };
    const sup = pOv.suppliers[0];

    if (!sup) {
      throw new Error('Expected seeded supplier');
    }

    const dualBillRes = await app.request('/api/purchases/bills', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `w5-vi-dual-${suffix}` },
      body: JSON.stringify({
        supplierId: sup.id,
        billDate: today,
        lines: [{ productId: prod.id, qty: 3, unitCostMajor: 500, taxRatePct: 0 }],
        expenseLines: [{ accountCode: '710101', description: 'Karachi Air Freight', amountMajor: 450, taxRatePct: 0 }],
      }),
    });
    expect(dualBillRes.status).toBe(201);
    const dualBill = (await dualBillRes.json()) as { bill: { totalMinor: string; lotsCreated: number; expenseLines: number } };
    expect(Number(dualBill.bill.totalMinor)).toBe(195000);
    expect(dualBill.bill.lotsCreated).toBe(1);
    expect(dualBill.bill.expenseLines).toBe(1);

    const expOnlyRes = await app.request('/api/purchases/bills', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `w5-vi-exp-${suffix}` },
      body: JSON.stringify({
        supplierId: sup.id,
        billDate: today,
        lines: [],
        expenseLines: [{ accountCode: '710101', description: 'Shop Electricity', amountMajor: 800, taxRatePct: 0 }],
      }),
    });
    expect(expOnlyRes.status).toBe(201);

    /* 6. Upgraded Dashboard Series & strict Trial Balance check */
    const dashRes = await app.request('/api/dashboard/overview?period=month&months=6');
    expect(dashRes.status).toBe(200);
    const dash = (await dashRes.json()) as {
      period: string;
      kpis: { trialBalanceBalanced: boolean };
      stockHealth: { totalSkus: number };
      cashFlowSeries: Array<{ month: string; cashIn: number; cashOut: number }>;
      agingChart: { receivables: Array<{ label: string; amount: number }>; payables: Array<{ label: string; amount: number }> };
      topCustomers: Array<{ name: string; balance: number }>;
      topSuppliers: Array<{ name: string; balance: number }>;
    };
    expect(dash.period).toBe('month');
    expect(dash.kpis.trialBalanceBalanced).toBe(true);
    expect(dash.stockHealth.totalSkus).toBeGreaterThan(0);
    expect(dash.cashFlowSeries.length).toBe(6);
    expect(dash.agingChart.receivables.length).toBe(7);
    expect(dash.agingChart.payables.length).toBe(7);
    expect(dash.topCustomers.length).toBeGreaterThan(0);
    expect(dash.topSuppliers.length).toBeGreaterThan(0);
  });
});
