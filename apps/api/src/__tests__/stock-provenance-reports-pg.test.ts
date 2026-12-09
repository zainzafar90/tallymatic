import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb } from '@tallymatic/db';
import { createApp } from '../app.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tallymatic_admin@127.0.0.1:5435/tallymatic';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tallymatic_app:tallymatic_app_dev@127.0.0.1:5435/tallymatic';

function sendJson(app: ReturnType<typeof createApp>, method: 'POST' | 'PATCH' | 'PUT', path: string, body: unknown, idemKey?: string) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };

  if (idemKey) {
    headers['Idempotency-Key'] = idemKey;
  }

  return app.request(path, { method, headers, body: JSON.stringify(body) });
}

async function runRep<T>(app: ReturnType<typeof createApp>, body: Record<string, unknown>): Promise<T> {
  const res = await sendJson(app, 'POST', '/api/reports/run', { basis: 'accrual', ...body });
  expect(res.status, await res.clone().text()).toBe(200);

  return ((await res.json()) as { report: T }).report;
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Stock Provenance, Dual-Clock Unification & Honest Historical Reports', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('enforces GDN FIFO reservation without double-consumption, supplier-scoped VC, lot-traced CLM supplier, SC warranty preservation, service SKUs, unified Dual-Clock, and historical cutoffs', async () => {
    const suffix = `${Date.now().toString().slice(-6)}f6`;
    const { org } = await bootstrapTenantOrg(adminDb, { name: `Prov Shop ${suffix}`, slug: `f6-${suffix}` });
    await adminDb.execute(sql`UPDATE organizations SET stn = '1234567890123' WHERE id = ${org.id}`);
    const ownerId = await ensureOrgOwnerUser(adminDb, org.id, `f6-${suffix}@tallymatic.pk`);
    const app = createApp({
      db: appDb,
      adminDb,
      resolveSession: async () => ({
        organizationId: org.id, actorId: ownerId, actorRole: 'owner', canOverrideWarranty: true, isOrgAdmin: true,
      }),
    });

    expect((await sendJson(app, 'POST', '/api/masters/business-units', { code: 'MOB', name: 'Mobiles', priorityRank: 1 })).status).toBe(201);
    const supA = (await (await sendJson(app, 'POST', '/api/masters/suppliers', { businessName: `SupA ${suffix}`, termDays: 30, defaultSupplierWarrantyDays: 90 })).json()) as { supplier: { id: string } };
    const supB = (await (await sendJson(app, 'POST', '/api/masters/suppliers', { businessName: `SupB ${suffix}`, termDays: 30, defaultSupplierWarrantyDays: 90 })).json()) as { supplier: { id: string } };
    const cust = (await (await sendJson(app, 'POST', '/api/masters/customers', { businessName: `Cust ${suffix}`, termDays: 15 })).json()) as { customer: { id: string } };
    const prod = (await (await sendJson(app, 'POST', '/api/masters/products', {
      name: `LCD Panel ${suffix}`, productType: 'stock', salePriceMajor: '5000', purchaseCostMajor: '3000',
      lowStockThreshold: 5, preferredSupplierId: supA.supplier.id, defaultSupplierWarrantyDays: 90, defaultCustomerWarrantyDays: 30,
    })).json()) as { product: { id: string } };
    const svc = (await (await sendJson(app, 'POST', '/api/masters/products', {
      name: `Screen Install Fee ${suffix}`, productType: 'service', salePriceMajor: '1000', purchaseCostMajor: '0',
    })).json()) as { product: { id: string } };
    const oosRes = await sendJson(app, 'POST', '/api/masters/products', {
      name: `Zero Stock IC ${suffix}`, productType: 'stock', salePriceMajor: '800', purchaseCostMajor: '400', lowStockThreshold: 3,
    });
    expect(oosRes.status).toBe(201);

    /* 1. Buy 3 units from SupB on 2026-11-10 (supplierWarrantyUntil = 2027-02-08) */
    const viRes = await sendJson(app, 'POST', '/api/purchases/bills', {
      supplierId: supB.supplier.id, billDate: '2026-11-10', dueDate: '2026-12-10',
      lines: [{ productId: prod.product.id, qty: 3, unitCostMajor: '3000', lotCode: `SUPB-${suffix}`, supplierWarrantyUntil: '2027-02-08' }],
    }, `f6-vi-${suffix}`);
    expect(viRes.status, await viRes.clone().text()).toBe(201);
    const vi = (await viRes.json()) as { bill: { id: string } };

    /* 2. Supplier Credit (VC) to SupA MUST FAIL because all stock belongs to SupB */
    const badVc = await sendJson(app, 'POST', '/api/purchases/credits', {
      supplierId: supA.supplier.id, creditDate: '2026-11-12', productId: prod.product.id, qty: 1, reason: 'Wrong supplier return',
    }, `f6-badvc-${suffix}`);
    expect(badVc.status).toBe(400);

    /* 3. Service SKU sells cleanly with zero FIFO layers */
    const svcSi = await sendJson(app, 'POST', '/api/sales/invoices', {
      customerId: cust.customer.id, invoiceDate: '2026-11-12',
      lines: [{ productId: svc.product.id, qty: 1, unitPriceMajor: '1000', taxRatePct: 0 }],
    }, `f6-svc-${suffix}`);
    expect(svcSi.status, await svcSi.clone().text()).toBe(201);

    /* 4. SO -> GDN reserves 2 of 3 units; concurrent direct SI for 2 units MUST FAIL (only 1 unit remains!) */
    const soRes = await sendJson(app, 'POST', '/api/sales/pipeline', {
      docType: 'SO', customerId: cust.customer.id, docDate: '2026-11-15',
      lines: [{ productId: prod.product.id, qty: 2, unitPriceMajor: '5000', taxRatePct: 0 }],
    }, `f6-so-${suffix}`);
    expect(soRes.status, await soRes.clone().text()).toBe(201);
    const so = (await soRes.json()) as { document: { id: string } };

    const gdnRes = await sendJson(app, 'POST', `/api/sales/orders/${so.document.id}/dispatch`, { docDate: '2026-11-16' });
    expect(gdnRes.status, await gdnRes.clone().text()).toBe(201);

    const oversellSi = await sendJson(app, 'POST', '/api/sales/invoices', {
      customerId: cust.customer.id, invoiceDate: '2026-11-17',
      lines: [{ productId: prod.product.id, qty: 2, unitPriceMajor: '5000', taxRatePct: 0 }],
    }, `f6-over-${suffix}`);
    expect(oversellSi.status).toBe(400);

    /* 5. Converting dispatched SO -> SI reuses GDN FIFO consumption (does NOT double-consume the remaining 1 unit!) */
    const soInvRes = await sendJson(app, 'POST', `/api/sales/orders/${so.document.id}/invoice`, { invoiceDate: '2026-11-18' }, `f6-soinv-${suffix}`);
    expect(soInvRes.status, await soInvRes.clone().text()).toBe(201);
    const soInv = (await soInvRes.json()) as { invoiceId: string };
    const invDetail = (await (await app.request(`/api/sales/invoices/${soInv.invoiceId}/detail`)).json()) as { lines: Array<{ id: string }> };

    /* 6. Warranty Claim on SupB's sold unit MUST attribute RMA to SupB (not preferredSupplier SupA!) */
    const clmRes = await sendJson(app, 'POST', '/api/claims', {
      customerId: cust.customer.id, invoiceId: soInv.invoiceId, invoiceLineId: invDetail.lines[0]?.id ?? '',
      claimDate: '2026-11-20', qty: 1, resolution: 'invoice_credit', reason: 'Dead pixel',
    }, `f6-clm-${suffix}`);
    expect(clmRes.status, await clmRes.clone().text()).toBe(201);
    const rmaRep = await runRep<{ rows: Array<{ supplier: string }> }>(app, { engineId: 'warranty_claims_rma', presetName: 'Open Supplier RMA Recovery' });
    expect(rmaRep.rows[0]?.supplier).toBe(`SupB ${suffix}`);

    /* 7. Good-stock SC return preserves original lot's supplierWarrantyUntil (2027-02-08) */
    const scRes = await sendJson(app, 'POST', '/api/sales/credits', {
      invoiceId: soInv.invoiceId, creditDate: '2026-11-22', restockType: 'good_stock',
      lines: [{ productId: prod.product.id, qty: 1 }],
    }, `f6-sc-${suffix}`);
    expect(scRes.status, await scRes.clone().text()).toBe(201);
    const shelfBoard = (await (await app.request('/api/inventory/shelf-warranty')).json()) as {
      lots: Array<{ lotCode: string; supplierWarrantyUntil: string | null; supplierName: string; isAtRisk: boolean }>;
    };
    const restockedLot = shelfBoard.lots.find((l) => l.lotCode.includes('SC-'));
    expect(restockedLot?.supplierWarrantyUntil).toBe('2027-02-08');
    expect(restockedLot?.supplierName).toBe(`SupB ${suffix}`);

    /* 8. Unified Dual-Clock count matches across Dashboard, Khata, and Shelf-Warranty */
    const dash = (await (await app.request('/api/dashboard/overview')).json()) as { kpis: { atRiskLots: number } };
    const khata = (await (await app.request('/api/khata/overview')).json()) as { summary: { atRiskLots: number } };
    expect(dash.kpis.atRiskLots).toBe(khata.summary.atRiskLots);
    expect(dash.kpis.atRiskLots).toBe(shelfBoard.lots.filter((l) => l.isAtRisk).length);

    /* 9. Historical Cutoff Test: Pay VI-001 on 2026-12-05 -> AP Aging on 2026-11-30 STILL shows 9,000 open! */
    const vpRes = await sendJson(app, 'POST', '/api/purchases/payments', {
      supplierId: supB.supplier.id, billId: vi.bill.id, paymentDate: '2026-12-05',
      amountMajor: '9000', paymentMode: 'bank_transfer', bankAccountCode: '230902',
    }, `f6-vp-${suffix}`);
    expect(vpRes.status, await vpRes.clone().text()).toBe(201);

    const apNov = await runRep<{ totals: { grandTotal: number } }>(app, { engineId: 'purchase_payables', presetName: 'Aged Creditors Summary', toDate: '2026-11-30' });
    expect(apNov.totals.grandTotal).toBe(9000);
    const apDec = await runRep<{ totals: { grandTotal: number } }>(app, { engineId: 'purchase_payables', presetName: 'Aged Creditors Summary', toDate: '2026-12-10' });
    expect(apDec.totals.grandTotal).toBe(0);

    /* 10. Distinct inventory variants (Out of Stock, Low Stock) + Honest Catalog + Zero Orphan Favourites */
    const oosRep = await runRep<{ rows: Array<{ product: string }> }>(app, { engineId: 'inventory_valuation', presetName: 'Out of Stock', toDate: '2026-12-10' });
    expect(oosRep.rows.some((r) => r.product === `Zero Stock IC ${suffix}`)).toBe(true);
    expect(oosRep.rows.some((r) => r.product === `LCD Panel ${suffix}`)).toBe(false);

    const lowRep = await runRep<{ rows: Array<{ product: string; qtyOnHand: number }> }>(app, { engineId: 'inventory_valuation', presetName: 'Low Stock', toDate: '2026-12-10' });
    expect(lowRep.rows.some((r) => r.product === `LCD Panel ${suffix}` && r.qtyOnHand === 2)).toBe(true);

    const smart = (await (await app.request('/api/settings/smart')).json()) as { favouriteReports: string[] };
    const catalog = (await (await app.request('/api/reports/catalog')).json()) as { engines: Array<{ id: string; presetCount: number; samplePresets: string[] }>; totalPresets: number };
    const engineIdSet = new Set(catalog.engines.map((e) => e.id));
    expect(smart.favouriteReports.every((k) => engineIdSet.has(k.split(':')[0] ?? ''))).toBe(true);
    expect(catalog.totalPresets).toBe(catalog.engines.reduce((s, e) => s + e.samplePresets.length, 0));

    /* 11. Distinct report presets: Bills Pivot, IRIS H1, Journal Day Book, GDN */
    expect((await sendJson(app, 'POST', '/api/platform/addons', { addonKey: 'addon_analytical', enabled: true })).status).toBe(200);
    const billsPivot = await runRep<{ title: string; rows: Array<{ party: string; annual: number }> }>(app, { engineId: 'analytical_crosstab', presetName: 'Bills Data (12-Month Pivot)', year: 2026 });
    expect(billsPivot.title).toContain('purchases');
    expect(billsPivot.rows.some((r) => r.party === `SupB ${suffix}` && r.annual === 9000)).toBe(true);
    const irisH1 = await runRep<{ title: string; columns: Array<{ key: string }> }>(app, { engineId: 'tax_compliance', presetName: 'Annexure H1 — All Products Stock Statement (IRIS)', fromDate: '2020-01-01', toDate: '2099-12-31' });
    expect(irisH1.title).toContain('Annexure H1');
    expect(irisH1.columns.some((c) => c.key === 'hsCode')).toBe(true);
    const jdb = await runRep<{ title: string; columns: Array<{ key: string }> }>(app, { engineId: 'ledger_activity', presetName: 'Journal Day Book' });
    expect(jdb.title).toContain('Journal Day Book');
    const gdnRep = await runRep<{ rows: Array<{ type: string }> }>(app, { engineId: 'fulfillment_notes', presetName: 'Goods Dispatch Note (By Date)' });
    expect(gdnRep.rows.length).toBeGreaterThanOrEqual(1);
    expect(gdnRep.rows.every((r) => r.type === 'GDN')).toBe(true);

    /* 12. Expired pinned lot rejection + VC historical AP aging cutoff + Quarantine ADO write-off */
    const expBill = (await (await sendJson(app, 'POST', '/api/purchases/bills', {
      supplierId: supA.supplier.id, billDate: '2026-11-01', dueDate: '2026-12-01',
      lines: [{ productId: prod.product.id, qty: 2, unitCostMajor: '2500', lotCode: `EXP-${suffix}`, shelfExpiryDate: '2026-11-05' }],
    }, `f6-expbill-${suffix}`)).json()) as { bill: { id: string } };
    const lotsResp = (await (await app.request('/api/inventory/shelf-warranty')).json()) as { lots: Array<{ id: string; lotCode: string }> };
    const expiredLot = lotsResp.lots.find((l) => l.lotCode === `EXP-${suffix}`);
    expect(expiredLot).toBeTruthy();

    const sellExpPinned = await sendJson(app, 'POST', '/api/sales/invoices', {
      customerId: cust.customer.id, invoiceDate: '2026-11-25',
      lines: [{ productId: prod.product.id, qty: 1, unitPriceMajor: '5000', taxRatePct: 0, lotId: expiredLot?.id }],
    }, `f6-pinexp-${suffix}`);
    expect(sellExpPinned.status).toBe(400);

    const vcSupA = await sendJson(app, 'POST', '/api/purchases/credits', {
      supplierId: supA.supplier.id, creditDate: '2026-11-20', billId: expBill.bill.id,
      productId: prod.product.id, qty: 1, reason: 'Expired lot return',
    }, `f6-vcsupa-${suffix}`);
    expect(vcSupA.status, await vcSupA.clone().text()).toBe(201);

    const apBeforeVc = await runRep<{ rows: Array<{ party: string; total: number }> }>(app, { engineId: 'purchase_payables', presetName: 'Aged Creditors Summary', toDate: '2026-11-15' });
    expect(apBeforeVc.rows.find((r) => r.party === `SupA ${suffix}`)?.total).toBe(5000);
    const apAfterVc = await runRep<{ rows: Array<{ party: string; total: number }> }>(app, { engineId: 'purchase_payables', presetName: 'Aged Creditors Summary', toDate: '2026-11-25' });
    expect(apAfterVc.rows.find((r) => r.party === `SupA ${suffix}`)?.total).toBe(2500);

    const whRes = (await (await app.request('/api/inventory/warehouses-overview')).json()) as { warehouses: Array<{ id: string; warehouseType: string }> };
    const qWh = whRes.warehouses.find((w) => w.warehouseType === 'quarantine_claim');
    /* ADO must NOT steal an open warranty claim's quarantine lot; only unlinked quarantine lots can be adjusted out */
    const blockedAdo = await sendJson(app, 'POST', '/api/inventory/adjustments', {
      direction: 'out', date: '2026-12-01', productId: prod.product.id, warehouseId: qWh?.id, qty: 1, reason: 'Blocked claim lot',
    }, `f6-adoq-blk-${suffix}`);
    expect(blockedAdo.status).toBe(400);
    const qSi = (await (await sendJson(app, 'POST', '/api/sales/invoices', {
      customerId: cust.customer.id, invoiceDate: '2026-11-26', lines: [{ productId: prod.product.id, qty: 1, unitPriceMajor: '5000', taxRatePct: 0 }],
    }, `f6-qsi-${suffix}`)).json()) as { invoiceId: string };
    expect((await sendJson(app, 'POST', '/api/sales/credits', {
      invoiceId: qSi.invoiceId, creditDate: '2026-11-28', restockType: 'quarantine_claim', lines: [{ productId: prod.product.id, qty: 1 }],
    }, `f6-qsc-${suffix}`)).status).toBe(201);
    const adoQ = await sendJson(app, 'POST', '/api/inventory/adjustments', {
      direction: 'out', date: '2026-12-01', productId: prod.product.id,
      warehouseId: qWh?.id, qty: 1, reason: 'Scrap dead quarantine panel',
    }, `f6-adoq-${suffix}`);
    expect(adoQ.status, await adoQ.clone().text()).toBe(201);

    const finalStmts = (await (await app.request('/api/accounting/statements')).json()) as { trialBalance: { isBalanced: boolean } };
    expect(finalStmts.trialBalance.isBalanced).toBe(true);
  });
});
