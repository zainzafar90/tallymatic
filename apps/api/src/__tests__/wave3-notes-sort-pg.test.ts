import { describe, expect, it } from 'vitest';
import { createDb } from '@tezaccount/db';
import { createApp } from '../app.js';
import { todayIsoDate } from '../infra/tenant-context.js';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tezaccount_admin@127.0.0.1:5435/tezaccount';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tezaccount_app:tezaccount_app_dev@127.0.0.1:5435/tezaccount';

function jsonPost(path: string, body: Record<string, unknown>, idem?: string): RequestInit & { path: string } {
  return {
    path,
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(idem ? { 'Idempotency-Key': idem } : {}) },
    body: JSON.stringify(body),
  };
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Wave 3: single Notes, statements/PDFs, and allowlisted sorting (PG 17)', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('round-trips Notes across SI, SR, VI, VP, POS, SO->SI, statements/timeline/PDFs and enforces safe sorting', async () => {
    const sfx = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const tenant = await bootstrapTenantOrg(adminDb, { name: `W3Org ${sfx}`, slug: `w3org-${sfx}` });
    const orgId = tenant.org.id;
    const ownerId = await ensureOrgOwnerUser(adminDb, orgId, `w3-${sfx}@tezaccount.pk`);
    let role: 'owner' | 'clerk' = 'owner';
    const app = createApp({
      db: appDb,
      adminDb,
      nodeEnv: 'test',
      resolveSession: async () => ({
        organizationId: orgId,
        actorId: ownerId,
        actorRole: role,
        canOverrideWarranty: true,
        isOrgAdmin: role === 'owner',
        hideCostAndMargin: role === 'clerk',
      }),
    });
    const post = (p: string, b: Record<string, unknown>, k?: string) => {
      const req = jsonPost(p, b, k);

      return app.request(req.path, req);
    };

    const buRes = await post('/api/masters/business-units', { code: 'GEN', name: 'General', colorHex: '#10b981', isDefault: true });

    expect(buRes.status).toBe(201);

    const cRes = await post('/api/masters/customers', { businessName: `Alpha Buyer ${sfx}`, termDays: 15, creditLimitMajor: '500000' });
    const c2Res = await post('/api/masters/customers', { businessName: `Zeta Buyer ${sfx}`, termDays: 15, creditLimitMajor: '500000' });
    const supRes = await post('/api/masters/suppliers', { businessName: `Main Vendor ${sfx}`, termDays: 15 });
    const pLowRes = await post('/api/masters/products', { code: `LOW-${sfx}`, name: `Cheap Cable ${sfx}`, productType: 'stock', salePriceMajor: '120', purchaseCostMajor: '900' });
    const pHighRes = await post('/api/masters/products', { code: `HI-${sfx}`, name: `Pro Panel ${sfx}`, productType: 'stock', salePriceMajor: '9500', purchaseCostMajor: '100' });

    const c1 = ((await cRes.json()) as { customer: { id: string } }).customer;
    const c2 = ((await c2Res.json()) as { customer: { id: string } }).customer;
    const sup = ((await supRes.json()) as { supplier: { id: string } }).supplier;
    const pLow = ((await pLowRes.json()) as { product: { id: string } }).product;
    const pHigh = ((await pHighRes.json()) as { product: { id: string } }).product;

    const today = todayIsoDate();
    const fundRes = await post('/api/accounting/journals', {
      entryDate: today,
      reference: `CAP-${sfx}`,
      memo: 'Seed opening cash',
      lines: [
        { accountCode: NOMINAL_CODES.CASH_ON_HAND, debitMajor: '50000', creditMajor: '0' },
        { accountCode: NOMINAL_CODES.OWNER_CAPITAL, debitMajor: '0', creditMajor: '50000' },
      ],
    }, `w3-cap-${sfx}`);

    expect(fundRes.status, await fundRes.text()).toBe(201);

    const billRes = await post('/api/purchases/bills', {
      supplierId: sup.id,
      billDate: today,
      reference: `SUP-INV-${sfx}`,
      notes: 'carton received via Asad',
      lines: [
        { productId: pLow.id, qty: 20, unitCostMajor: '900', taxRatePct: 0 },
        { productId: pHigh.id, qty: 20, unitCostMajor: '100', taxRatePct: 0 },
      ],
      inlinePayment: { amountMajor: '5000', paymentMode: 'cash', bankAccountCode: '230901', notes: 'advance cash via Asad' },
    }, `w3-vi-${sfx}`);
    const billBody = (await billRes.json()) as { bill?: { id: string } };

    expect(billRes.status, JSON.stringify(billBody)).toBe(201);

    const vpRes = await post('/api/purchases/payments', {
      supplierId: sup.id,
      paymentDate: today,
      amountMajor: '3000',
      whtMajor: '0',
      paymentMode: 'cash',
      bankAccountCode: '230901',
      allocationMode: 'pro_rata',
      notes: 'tauheed cash counter',
    }, `w3-vp-${sfx}`);

    expect(vpRes.status).toBe(201);

    const invRes = await post('/api/sales/invoices', {
      customerId: c1.id,
      invoiceDate: today,
      notes: 'ep asad parcel',
      lines: [{ productId: pHigh.id, qty: 2, taxRatePct: 0 }],
      inlineReceipt: { amountMajor: '4000', paymentMode: 'cash', bankAccountCode: '230901' },
    }, `w3-si-${sfx}`);

    expect(invRes.status).toBe(201);

    const posRes = await post('/api/pos/checkout', {
      customerId: c2.id,
      saleDate: today,
      paymentMode: 'cash',
      tenderedMajor: '500',
      notes: 'counter rush pickup',
      clientOfflineId: `w3-pos-${sfx}`,
      lines: [{ productId: pLow.id, qty: 2, taxRatePct: 0 }],
    }, `w3-pos-${sfx}`);
    const posBody = (await posRes.json()) as { receipt: { notes?: string } };

    expect(posRes.status).toBe(201);
    expect(posBody.receipt.notes).toBe('counter rush pickup');

    const soRes = await post('/api/sales/pipeline', {
      docType: 'SO',
      customerId: c2.id,
      docDate: today,
      reference: `EXT-SO-${sfx}`,
      notes: 'so special memo',
      lines: [{ productId: pLow.id, qty: 1, unitPriceMajor: '120', taxPct: 0 }],
    }, `w3-so-${sfx}`);
    const soBody = (await soRes.json()) as { document?: { id: string } };

    expect(soRes.status, JSON.stringify(soBody)).toBe(201);

    const convRes = await post(`/api/sales/orders/${soBody.document?.id ?? ''}/invoice`, { invoiceDate: today }, `w3-conv-${sfx}`);
    const convBody = (await convRes.json()) as { invoiceId?: string };

    expect(convRes.status, JSON.stringify(convBody)).toBe(201);

    const invDetailRes = await app.request(`/api/sales/invoices/${convBody.invoiceId ?? ''}/detail`);
    const invDetail = (await invDetailRes.json()) as { invoice: { reference: string; notes: string } };

    expect(invDetail.invoice.reference).toBe(`EXT-SO-${sfx}`);
    expect(invDetail.invoice.notes).toBe('so special memo');

    const siSearch = (await (await app.request('/api/sales/invoices?q=ep+asad')).json()) as { invoices: Array<{ notes?: string }> };
    const srSearch = (await (await app.request('/api/sales/receipts?q=ep+asad&paymentMode=cash')).json()) as { receipts: Array<{ notes: string }> };
    const viSearch = (await (await app.request('/api/purchases/overview?tab=bills&q=carton+received')).json()) as { bills: Array<{ notes?: string }>; payments: unknown[] };
    const vpSearch = (await (await app.request('/api/purchases/overview?tab=payments&q=tauheed+cash&paymentMode=cash')).json()) as { payments: Array<{ notes?: string; paymentMode?: string }> };

    expect(siSearch.invoices.some((i) => i.notes === 'ep asad parcel')).toBe(true);
    expect(srSearch.receipts.some((r) => r.notes === 'ep asad parcel')).toBe(true);
    expect(viSearch.bills.some((b) => b.notes === 'carton received via Asad')).toBe(true);
    expect(vpSearch.payments.some((p) => p.notes === 'tauheed cash counter' && p.paymentMode === 'cash')).toBe(true);

    const custStmt = (await (await app.request(`/api/sales/customers/${c1.id}/statement`)).json()) as { rows: Array<{ notes?: string }> };
    const supStmt = (await (await app.request(`/api/purchases/suppliers/${sup.id}/statement`)).json()) as { rows: Array<{ notes?: string }> };
    const timeline = (await (await app.request(`/api/khata/customers/${c1.id}/timeline`)).json()) as { rows: Array<{ notes?: string }> };

    expect(custStmt.rows.some((r) => r.notes === 'ep asad parcel')).toBe(true);
    expect(supStmt.rows.some((r) => r.notes === 'carton received via Asad')).toBe(true);
    expect(supStmt.rows.some((r) => r.notes === 'tauheed cash counter')).toBe(true);
    expect(timeline.rows.some((r) => r.notes === 'ep asad parcel')).toBe(true);

    const billPdf = await app.request(`/api/purchases/bills/${billBody.bill?.id ?? ''}/pdf`);
    const stmtPdf = await app.request(`/api/sales/customers/${c1.id}/statement/pdf`);

    expect(billPdf.status).toBe(200);
    expect((await billPdf.text()).startsWith('%PDF-')).toBe(true);
    expect(stmtPdf.status).toBe(200);
    expect((await stmtPdf.text()).startsWith('%PDF-')).toBe(true);

    const prodAsc = (await (await app.request('/api/masters?entity=products&sortBy=salePrice&sortDir=asc')).json()) as { products: Array<{ id: string }> };
    const prodDesc = (await (await app.request('/api/masters?entity=products&sortBy=salePrice&sortDir=desc')).json()) as { products: Array<{ id: string }> };

    expect(prodAsc.products[0]?.id).toBe(pLow.id);
    expect(prodDesc.products[0]?.id).toBe(pHigh.id);

    role = 'clerk';
    const costSortAttempt = (await (await app.request('/api/masters?entity=products&sortBy=purchaseCost&sortDir=desc')).json()) as { products: Array<{ id: string }> };
    const defaultSort = (await (await app.request('/api/masters?entity=products')).json()) as { products: Array<{ id: string }> };

    expect(costSortAttempt.products.map((p) => p.id)).toEqual(defaultSort.products.map((p) => p.id));

    role = 'owner';
    const invDesc = (await (await app.request('/api/sales/invoices?sortBy=total&sortDir=desc')).json()) as { invoices: Array<{ total: number }> };
    const invAsc = (await (await app.request('/api/sales/invoices?sortBy=total&sortDir=asc')).json()) as { invoices: Array<{ total: number }> };

    expect(invDesc.invoices[0]?.total).toBeGreaterThanOrEqual(invDesc.invoices[invDesc.invoices.length - 1]?.total ?? 0);
    expect(invAsc.invoices[0]?.total).toBeLessThanOrEqual(invAsc.invoices[invAsc.invoices.length - 1]?.total ?? 0);
  });
});
