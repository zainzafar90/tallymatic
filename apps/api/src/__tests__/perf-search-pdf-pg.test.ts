import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { createDb } from '@tezaccount/db';
import { todayIsoDate } from '../infra/tenant-context.js';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { renderReportPdfBuffer } from '../modules/reports/report-pdf.renderer.js';
import { createStressApp, getReq, postJson, seedScaleTenant } from './perf-load-stress.helper.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tezaccount_admin@127.0.0.1:5435/tezaccount';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tezaccount_app:tezaccount_app_dev@127.0.0.1:5435/tezaccount';

describe.skipIf(!process.env.RUN_PG_TESTS)('PostgreSQL 17 Trigram Search, Pagination & Fast Vector PDF Suite', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('searches 300 SKUs via pg_trgm, serves paginated slim registers, and exports valid fast vector PDFs', async () => {
    const today = todayIsoDate();
    const { org, app } = await createStressApp(adminDb, appDb, 'searchpdf');

    await seedScaleTenant(appDb, org.id, today);

    const srchRes = await getReq(app, '/api/masters/search?type=products&q=SKU-14&limit=15');

    expect(srchRes.status).toBe(200);
    const srch = (await srchRes.json()) as { total: number; items: Array<{ id: string; code: string; stockOnHand: number }> };

    expect(srch.total).toBeGreaterThanOrEqual(11);
    expect(srch.items[0]?.code).toBe('SKU-14');
    expect(srch.items[0]?.stockOnHand).toBe(10);

    /* Multi-token search, literal wildcard escaping, inStock filter, and batch ids lookup */
    const multiTok = (await (await getReq(app, '/api/masters/search?type=products&q=Part%2014%20SKU-14&inStock=1')).json()) as {
      items: Array<{ code: string }>;
    };

    expect(multiTok.items.some((p) => p.code === 'SKU-14')).toBe(true);
    const literalWild = (await (await getReq(app, '/api/masters/search?type=products&q=%25_%25')).json()) as { total: number };

    expect(literalWild.total).toBe(0);
    const byIds = (await (await getReq(app, `/api/masters/search?type=products&ids=${srch.items[0]?.id ?? ''}`)).json()) as {
      items: Array<{ code: string; lots: unknown[] }>;
    };

    expect(byIds.items[0]?.code).toBe('SKU-14');
    /* Empty-query combobox opens must return 200 cleanly for all 3 entity types */
    expect((await getReq(app, '/api/masters/search?type=products&q=&limit=10')).status).toBe(200);
    expect((await getReq(app, '/api/masters/search?type=customers&q=&limit=10')).status).toBe(200);
    expect((await getReq(app, '/api/masters/search?type=suppliers&q=&limit=10')).status).toBe(200);

    const custSrch = (await (await getReq(app, '/api/masters/search?type=customers&q=Shop%2025&limit=5')).json()) as {
      items: Array<{ businessName: string }>;
    };

    expect(custSrch.items.some((c) => c.businessName === 'Shop 25')).toBe(true);

    const makeCat = async (name: string) => ((await (await postJson(app, '/api/masters/categories', { name })).json()) as { category: { id: string } }).category.id;
    const [catA, catB, catC] = [await makeCat('Cat A'), await makeCat('Cat B'), await makeCat('Cat C')];

    for (const [code, categoryId] of [['MC-A', catA], ['MC-B', catB], ['MC-C', catC]] as const) {
      expect((await postJson(app, '/api/masters/products', { code, name: `Multi ${code}`, purchaseCostMajor: '10', salePriceMajor: '20', categoryId })).status).toBe(201);
    }

    const byCats = (await (await getReq(app, `/api/masters/search?type=products&q=Multi&categoryId=${catA},${catB}`)).json()) as { items: Array<{ code: string }> };

    expect(byCats.items.map((p) => p.code).sort()).toEqual(['MC-A', 'MC-B']);
    expect((await getReq(app, '/api/masters/search?type=products&categoryId=not-a-uuid')).status).toBe(400);

    const shopIds = ((await (await getReq(app, '/api/masters/search?type=customers&q=Shop&limit=40')).json()) as { items: Array<{ id: string }> }).items.map((c) => c.id);
    const byCustomers = (await (await getReq(app, `/api/sales/invoices?limit=500&slim=1&customerIds=${shopIds.slice(0, 2).join(',')}`)).json()) as { invoices: Array<{ customerId: string }> };

    expect(byCustomers.invoices.length).toBeGreaterThan(0);
    expect(byCustomers.invoices.every((i) => shopIds.slice(0, 2).includes(i.customerId))).toBe(true);
    expect(new Set(byCustomers.invoices.map((i) => i.customerId)).size).toBe(2);
    expect((await getReq(app, '/api/sales/invoices?slim=1&customerIds=bad')).status).toBe(400);

    const [mPage, sPage, pPage, kPage] = await Promise.all([
      getReq(app, '/api/masters?limit=20&offset=0&stockFilter=in_stock').then((r) => r.json() as Promise<{ totals: { products: number }; products: unknown[] }>),
      getReq(app, '/api/sales/invoices?limit=20&slim=1&docType=SI&statusFilter=open').then((r) => r.json() as Promise<{ totalInvoices: number; invoices: unknown[]; products: unknown[] }>),
      getReq(app, '/api/purchases/overview?limit=20&slim=1').then((r) => r.json() as Promise<{ totalBills: number; totalOrders: number; totalPayments: number; products: unknown[] }>),
      getReq(app, '/api/khata/overview?limit=15&slim=1&showZero=1').then((r) => r.json() as Promise<{ totalCustomers: number; customers: unknown[]; products: unknown[] }>),
    ]);

    expect(mPage.totals.products).toBe(300);
    expect(mPage.products).toHaveLength(20);
    expect(sPage.totalInvoices).toBe(150);
    expect(sPage.invoices).toHaveLength(20);
    expect(sPage.products).toHaveLength(0);
    expect(pPage.products).toHaveLength(0);
    expect(typeof pPage.totalOrders).toBe('number');
    expect(typeof pPage.totalPayments).toBe('number');
    expect(kPage.totalCustomers).toBe(50);
    expect(kPage.customers).toHaveLength(15);
    expect(kPage.products).toHaveLength(0);

    /* Customer-name search on paginated sales register + clean 400 on invalid float limit */
    const invByCust = (await (await getReq(app, '/api/sales/invoices?q=Shop%2025&limit=20&slim=1')).json()) as {
      invoices: Array<{ customerName: string }>;
    };

    expect(invByCust.invoices.length).toBeGreaterThan(0);
    expect(invByCust.invoices.every((r) => r.customerName === 'Shop 25')).toBe(true);
    expect((await getReq(app, '/api/masters?limit=1.5')).status).toBe(400);
    expect((await getReq(app, '/api/sales/invoices?limit=1.5')).status).toBe(400);
    expect((await getReq(app, '/api/purchases/overview?offset=-5')).status).toBe(400);
    expect((await getReq(app, '/api/khata/overview?limit=abc')).status).toBe(400);

    /* Fast direct-stream tabular vector PDF export */
    const pdfRes = await postJson(app, '/api/reports/export', {
      engineId: 'inventory_valuation', presetName: 'Inventory Valuation', basis: 'accrual', format: 'pdf',
    });

    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers.get('content-type')).toContain('application/pdf');
    const pdfBytes = Buffer.from(await pdfRes.arrayBuffer());
    const pdfText = pdfBytes.toString('latin1');

    expect(pdfText.startsWith('%PDF-1.4')).toBe(true);
    expect(pdfText.includes('%%EOF')).toBe(true);
    expect(pdfBytes.byteLength).toBeGreaterThan(2000);
  });

  it('invalidates cached Invoice PDF immediately when a receipt settles part of the invoice', async () => {
    const today = todayIsoDate();
    const { app, suffix } = await createStressApp(adminDb, appDb, 'pdfcache');
    const unit = (await (await postJson(app, '/api/masters/business-units', { code: 'PC', name: 'Cache Unit', priorityRank: 1 })).json()) as { businessUnit: { id: string } };
    const sup = (await (await postJson(app, '/api/masters/suppliers', { businessName: 'Cache Vendor', termDays: 15 })).json()) as { supplier: { id: string } };
    const cust = (await (await postJson(app, '/api/masters/customers', { businessName: 'Cache Buyer', termDays: 15, creditLimitMajor: '9999999' })).json()) as { customer: { id: string } };
    const prod = (await (await postJson(app, '/api/masters/products', { code: `PC-${suffix.slice(-4)}`, name: 'OLED Screen', purchaseCostMajor: '2000', salePriceMajor: '5000', defaultBusinessUnitId: unit.businessUnit.id })).json()) as { product: { id: string } };

    expect((await postJson(app, '/api/purchases/bills', {
      supplierId: sup.supplier.id, billDate: today, lines: [{ productId: prod.product.id, qty: 5, unitCostMajor: '2000', taxRatePct: 0 }],
    }, `pc-vi-${suffix}`)).status).toBe(201);

    const inv = (await (await postJson(app, '/api/sales/invoices', {
      customerId: cust.customer.id, invoiceDate: today, lines: [{ productId: prod.product.id, qty: 2, unitPriceMajor: '5000', taxRatePct: 0 }],
    }, `pc-si-${suffix}`)).json()) as { invoiceId: string };

    const pdf1 = Buffer.from(await (await getReq(app, `/api/sales/invoices/${inv.invoiceId}/pdf?template=a4`)).arrayBuffer());
    const pdf1Repeat = Buffer.from(await (await getReq(app, `/api/sales/invoices/${inv.invoiceId}/pdf?template=a4`)).arrayBuffer());

    expect(pdf1.equals(pdf1Repeat)).toBe(true);

    /* Record PKR 4,000 receipt -> invoice status & paid amount change -> PDF cache must miss and regenerate */
    expect((await postJson(app, '/api/sales/tranches', {
      customerId: cust.customer.id, invoiceId: inv.invoiceId, paymentDate: today, amountMajor: 4000,
      paymentMode: 'cash', bankAccountCode: NOMINAL_CODES.CASH_ON_HAND, allocationMode: 'pro_rata',
    }, `pc-sr-${suffix}`)).status).toBe(201);

    const pdf2 = Buffer.from(await (await getReq(app, `/api/sales/invoices/${inv.invoiceId}/pdf?template=a4`)).arrayBuffer());

    expect(pdf2.toString('latin1').startsWith('%PDF-')).toBe(true);
    expect(pdf2.equals(pdf1)).toBe(false);

    /* Mutating customer name must also invalidate cached Invoice PDF via full-payload hash */
    const patchRes = await app.request(`/api/masters/customers/${cust.customer.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ businessName: 'Cache Buyer Renamed' }),
    });

    expect(patchRes.status).toBe(200);
    const pdf3 = Buffer.from(await (await getReq(app, `/api/sales/invoices/${inv.invoiceId}/pdf?template=a4`)).arrayBuffer());

    expect(pdf3.equals(pdf2)).toBe(false);
  });

  it('clips wide uppercase glyphs cleanly with valid PDF clip paths and zero nested BT operators', async () => {
    const buf = await renderReportPdfBuffer({
      engineId: 'inventory_valuation',
      title: 'Wide Glyph Clipping Verification',
      presetName: 'Inventory Valuation',
      basis: 'accrual',
      generatedAt: '2026-12-08T00:00:00.000Z',
      emptyReason: 'ok',
      columns: [
        { key: 'code', label: 'Code', type: 'string' },
        { key: 'name', label: 'Name', type: 'string' },
        { key: 'qty', label: 'Qty', type: 'number' },
      ],
      rows: [
        { code: 'WWWWWWWWWWWWWWWWWWWW', name: 'MMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMM', qty: 123456 },
        { code: 'r'.repeat(100), name: 'Æ'.repeat(60), qty: 999 },
      ],
      totals: { totalQty: 123456 },
    });
    const raw = buf.toString('latin1');
    const streams: string[] = [];
    let pos = 0;

    while (true) {
      const s = raw.indexOf('stream\n', pos);

      if (s < 0) {
        break;
      }

      const e = raw.indexOf('\nendstream', s + 7);
      const inflated = inflateSync(buf.subarray(s + 7, e)).toString('latin1');

      streams.push(inflated);
      pos = e + 10;
    }

    const joined = streams.join('\n');

    expect(joined).toContain('re W n');
    expect(joined).toContain('..');
    expect(joined).not.toMatch(/BT[^E]*BT/);
  });
});
