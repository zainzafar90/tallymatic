import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { claims, createDb, orgMemberPolicies, withTenantTx } from '@tallymatic/db';
import { createApp } from '../app.js';
import type { ActorRole } from '../infra/tenant-context.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';
import { seedDemoShopSubscription } from '../modules/tenant/seed-demo-subscription.helper.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tallymatic_admin@127.0.0.1:5435/tallymatic';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tallymatic_app:tallymatic_app_dev@127.0.0.1:5435/tallymatic';

function send(app: ReturnType<typeof createApp>, method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown, key?: string) {
  return app.request(path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(key ? { 'Idempotency-Key': key } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Codex P1 Regressions — Cost Privacy, WHT Cashbox, Mixed Claims, GDN Void/History, POS Price Lists', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('closes all 6 P1 defects end-to-end against PostgreSQL 17', async () => {
    const suffix = `${Date.now().toString().slice(-6)}cx`;
    const { org } = await bootstrapTenantOrg(adminDb, { name: `Codex P1 ${suffix}`, slug: `cx-${suffix}` });
    const ownerId = await ensureOrgOwnerUser(adminDb, org.id, `cx-${suffix}@tallymatic.pk`);

    await seedDemoShopSubscription(adminDb, org.id);

    let role: ActorRole = 'owner';
    const app = createApp({
      db: appDb, adminDb,
      resolveSession: async () => ({
        organizationId: org.id, actorId: ownerId, actorRole: role,
        canOverrideWarranty: role === 'owner' || role === 'manager', isOrgAdmin: role === 'owner',
      }),
    });

    expect((await send(app, 'POST', '/api/masters/business-units', { code: 'MOB', name: 'Mobiles', priorityRank: 1 })).status).toBe(201);
    const supA = (await (await send(app, 'POST', '/api/masters/suppliers', { businessName: `SupA ${suffix}`, termDays: 30 })).json()) as { supplier: { id: string } };
    const supB = (await (await send(app, 'POST', '/api/masters/suppliers', { businessName: `SupB ${suffix}`, termDays: 30 })).json()) as { supplier: { id: string } };
    const cust = (await (await send(app, 'POST', '/api/masters/customers', { businessName: `Wholesale Buyer ${suffix}`, termDays: 15 })).json()) as { customer: { id: string } };
    const prod = (await (await send(app, 'POST', '/api/masters/products', {
      name: `Mixed Panel ${suffix}`, productType: 'stock', salePriceMajor: '6000', purchaseCostMajor: '1000',
      warrantyCapPolicy: 'capped_by_supplier', defaultCustomerWarrantyDays: 90, defaultSupplierWarrantyDays: 90,
      preferredSupplierId: supA.supplier.id,
    })).json()) as { product: { id: string } };

    /* P1-1: Cost-hidden clerk AND policy-restricted manager blocked on financial_statements, ledger_activity, and exports */
    role = 'clerk';
    expect((await send(app, 'POST', '/api/reports/run', { engineId: 'financial_statements', presetName: 'Profit & Loss Account', basis: 'accrual' })).status).toBe(403);
    expect((await send(app, 'POST', '/api/reports/run', { engineId: 'ledger_activity', presetName: 'Nominal Activities', basis: 'accrual' })).status).toBe(403);
    expect((await send(app, 'POST', '/api/reports/export', { engineId: 'financial_statements', presetName: 'Profit & Loss Account', basis: 'accrual', format: 'csv' })).status).toBe(403);

    role = 'manager';
    await adminDb.update(orgMemberPolicies).set({ hideCostAndMargin: true }).where(eq(orgMemberPolicies.userId, ownerId));
    expect((await send(app, 'POST', '/api/reports/run', { engineId: 'financial_statements', presetName: 'Profit & Loss Account', basis: 'accrual' })).status).toBe(403);
    expect((await send(app, 'POST', '/api/reports/run', { engineId: 'ledger_activity', presetName: 'Nominal Activities', basis: 'accrual' })).status).toBe(403);
    expect((await send(app, 'POST', '/api/reports/export', { engineId: 'ledger_activity', presetName: 'Nominal Activities', basis: 'accrual', format: 'xlsx' })).status).toBe(403);
    expect((await send(app, 'POST', '/api/reports/run', { engineId: 'analytical_crosstab', presetName: 'Bills Data (12-Month Pivot)', basis: 'accrual' })).status).toBe(403);
    await adminDb.update(orgMemberPolicies).set({ hideCostAndMargin: false }).where(eq(orgMemberPolicies.userId, ownerId));
    role = 'owner';

    /* P1-3: Mixed-layer claim uses exact per-layer cost (1,000 vs 9,000) and each lot's own warranty deadline */
    expect((await send(app, 'POST', '/api/purchases/bills', {
      supplierId: supA.supplier.id, billDate: '2026-11-01', dueDate: '2026-12-01',
      lines: [{ productId: prod.product.id, qty: 1, unitCostMajor: '1000', lotCode: `LOTA-${suffix}`, supplierWarrantyUntil: '2026-12-31' }],
    }, `cx-va-${suffix}`)).status).toBe(201);
    expect((await send(app, 'POST', '/api/purchases/bills', {
      supplierId: supB.supplier.id, billDate: '2026-11-02', dueDate: '2026-12-02',
      lines: [{ productId: prod.product.id, qty: 1, unitCostMajor: '9000', lotCode: `LOTB-${suffix}`, supplierWarrantyUntil: '2027-06-30' }],
    }, `cx-vb-${suffix}`)).status).toBe(201);

    const mixedSiRes = await send(app, 'POST', '/api/sales/invoices', {
      customerId: cust.customer.id, invoiceDate: '2026-11-10',
      lines: [{ productId: prod.product.id, qty: 2, unitPriceMajor: '5000', taxRatePct: 0 }],
    }, `cx-mix-${suffix}`);
    expect(mixedSiRes.status, await mixedSiRes.clone().text()).toBe(201);
    const mixedSi = (await mixedSiRes.json()) as { invoiceId: string };
    const mixDetail = (await (await send(app, 'GET', `/api/sales/invoices/${mixedSi.invoiceId}/detail`)).json()) as { lines: Array<{ id: string }> };
    const mixLineId = mixDetail.lines[0]?.id ?? '';

    /* Reject single claim spanning both incompatible lots */
    const splitReject = await send(app, 'POST', '/api/claims', {
      customerId: cust.customer.id, invoiceId: mixedSi.invoiceId, invoiceLineId: mixLineId,
      claimDate: '2026-12-15', qty: 2, resolution: 'invoice_credit', reason: 'Spanning two supplier lots',
    }, `cx-split-${suffix}`);
    expect(splitReject.status).toBe(400);

    /* Claim 1 (Lot A): exact cost 1,000, Supplier A */
    const clmA = await send(app, 'POST', '/api/claims', {
      customerId: cust.customer.id, invoiceId: mixedSi.invoiceId, invoiceLineId: mixLineId,
      claimDate: '2026-12-20', qty: 1, resolution: 'invoice_credit', approvedAmountMajor: '5000', reason: 'Lot A defect',
    }, `cx-clma-${suffix}`);
    expect(clmA.status, await clmA.clone().text()).toBe(201);
    const clmAJson = (await clmA.json()) as { claimId: string };

    /* Claim 2 (Lot B) on 2027-01-15 (AFTER Lot A's 2026-12-31 expiry!): succeeds using Lot B warranty (2027-06-30) & exact cost 9,000 */
    const clmB = await send(app, 'POST', '/api/claims', {
      customerId: cust.customer.id, invoiceId: mixedSi.invoiceId, invoiceLineId: mixLineId,
      claimDate: '2027-01-15', qty: 1, resolution: 'invoice_credit', approvedAmountMajor: '5000', reason: 'Lot B defect',
    }, `cx-clmb-${suffix}`);
    expect(clmB.status, await clmB.clone().text()).toBe(201);
    const clmBJson = (await clmB.json()) as { claimId: string };

    const dbClaims = await withTenantTx(appDb, org.id, (tx) => tx.select().from(claims));
    const rowA = dbClaims.find((c) => c.id === clmAJson.claimId);
    const rowB = dbClaims.find((c) => c.id === clmBJson.claimId);

    expect(rowA?.supplierId).toBe(supA.supplier.id);
    expect(rowA?.carryingCostMinor).toBe(100000n);
    expect(rowB?.supplierId).toBe(supB.supplier.id);
    expect(rowB?.carryingCostMinor).toBe(900000n);
    expect(rowB?.warrantyStatusAtClaim).toBe('valid');

    /* P1-4 & P1-5: GDN dispatch Nov 20 -> SI -> Void Dec 5 -> Nov 30 historical valuation = 5, Dec 5 = 10, redispatch & reinvoice succeeds */
    expect((await send(app, 'POST', '/api/purchases/bills', {
      supplierId: supA.supplier.id, billDate: '2026-11-01', dueDate: '2026-12-01',
      lines: [{ productId: prod.product.id, qty: 10, unitCostMajor: '2000', lotCode: `LOT10-${suffix}` }],
    }, `cx-v10-${suffix}`)).status).toBe(201);

    const soRes = await send(app, 'POST', '/api/sales/pipeline', {
      docType: 'SO', customerId: cust.customer.id, docDate: '2026-11-18',
      lines: [{ productId: prod.product.id, qty: 5, unitPriceMajor: '6000', taxRatePct: 0 }],
    }, `cx-so-${suffix}`);
    expect(soRes.status).toBe(201);
    const so = (await soRes.json()) as { document: { id: string } };

    expect((await send(app, 'POST', `/api/sales/orders/${so.document.id}/dispatch`, { docDate: '2026-11-20' })).status).toBe(201);
    const si1Res = await send(app, 'POST', `/api/sales/orders/${so.document.id}/invoice`, { invoiceDate: '2026-11-20' }, `cx-si1-${suffix}`);
    expect(si1Res.status).toBe(201);
    const si1 = (await si1Res.json()) as { invoiceId: string };

    expect((await send(app, 'POST', `/api/sales/invoices/${si1.invoiceId}/void`, { voidDate: '2026-12-05', reason: 'Void GDN invoice' })).status).toBe(200);

    const valNov30 = (await (await send(app, 'POST', '/api/reports/run', { engineId: 'inventory_valuation', presetName: 'Stock Valuation (By Location)', toDate: '2026-11-30', basis: 'accrual' })).json()) as {
      report: { rows: Array<{ code: string; qty: number }> };
    };
    const valDec05 = (await (await send(app, 'POST', '/api/reports/run', { engineId: 'inventory_valuation', presetName: 'Stock Valuation (By Location)', toDate: '2026-12-05', basis: 'accrual' })).json()) as {
      report: { rows: Array<{ code: string; qty: number }> };
    };
    expect(valNov30.report.rows.reduce((s, r) => s + r.qty, 0)).toBe(5);
    expect(valDec05.report.rows.reduce((s, r) => s + r.qty, 0)).toBe(10);

    /* Redispatch reopened SO and reconvert cleanly without GDN_QTY_MISMATCH */
    expect((await send(app, 'POST', `/api/sales/orders/${so.document.id}/dispatch`, { docDate: '2026-12-06' })).status).toBe(201);
    const si2Res = await send(app, 'POST', `/api/sales/orders/${so.document.id}/invoice`, { invoiceDate: '2026-12-06' }, `cx-si2-${suffix}`);
    expect(si2Res.status, await si2Res.clone().text()).toBe(201);

    /* P1-2: Division Cashbox counts CASH ONLY (9,000), NEVER WHT (1,000) */
    const whtSiRes = await send(app, 'POST', '/api/sales/invoices', {
      customerId: cust.customer.id, invoiceDate: '2026-12-07',
      lines: [{ productId: prod.product.id, qty: 1, unitPriceMajor: '10000', taxRatePct: 0 }],
    }, `cx-whtsi-${suffix}`);
    expect(whtSiRes.status).toBe(201);
    const whtSi = (await whtSiRes.json()) as { invoiceId: string };
    const rcpRes = await send(app, 'POST', '/api/sales/tranches', {
      customerId: cust.customer.id, invoiceId: whtSi.invoiceId, paymentDate: '2026-12-07',
      amountMajor: '9000', whtMajor: '1000', paymentMode: 'cash', allocationMode: 'pro_rata',
    }, `cx-rcp-${suffix}`);
    expect(rcpRes.status, await rcpRes.clone().text()).toBe(201);

    const dash = (await (await send(app, 'GET', '/api/dashboard/overview?role=executive&period=fy&months=6')).json()) as { unitSummary: Array<{ code: string; collected: number }> };
    const khata = (await (await send(app, 'GET', '/api/khata/overview')).json()) as { businessUnits: Array<{ code: string; cashCollected: number }> };
    const buRep = (await (await send(app, 'POST', '/api/reports/run', { engineId: 'business_unit_settlement', basis: 'accrual' })).json()) as { report: { rows: Array<{ code: string; collected: number }> } };

    expect(dash.unitSummary.find((u) => u.code === 'MOB')?.collected).toBe(9000);
    expect(khata.businessUnits.find((u) => u.code === 'MOB')?.cashCollected).toBe(9000);
    expect(buRep.report.rows.find((r) => r.code === 'MOB')?.collected).toBe(9000);

    /* P1-6: POS resolves Customer Wholesale Price List (5,200) identically to New Invoice preview & Khata (not 6,000 catalogue) */
    const pl = (await (await send(app, 'POST', '/api/inventory/price-lists', { name: `Wholesale ${suffix}` })).json()) as { priceList: { id: string } };
    expect((await send(app, 'PUT', `/api/inventory/price-lists/${pl.priceList.id}/rates`, { items: [{ productId: prod.product.id, customPriceMajor: '5200', overrideDiscounts: true }] })).status).toBe(200);
    expect((await send(app, 'PUT', `/api/inventory/price-lists/${pl.priceList.id}/customers`, { customerIds: [cust.customer.id] })).status).toBe(200);

    const preview = (await (await send(app, 'POST', '/api/sales/invoices/preview', {
      customerId: cust.customer.id, invoiceDate: '2026-12-07',
      lines: [{ productId: prod.product.id, qty: 1, taxRatePct: 0 }],
    })).json()) as { total: number };
    const khataSi = (await (await send(app, 'POST', '/api/sales/invoices', {
      customerId: cust.customer.id, invoiceDate: '2026-12-07',
      lines: [{ productId: prod.product.id, qty: 1, taxRatePct: 0 }],
    }, `cx-kh-${suffix}`)).json()) as { invoiceId: string };
    const khataDetail = (await (await send(app, 'GET', `/api/sales/invoices/${khataSi.invoiceId}/detail`)).json()) as { invoice: { total: number } };
    const posRes = await send(app, 'POST', '/api/pos/checkout', {
      customerId: cust.customer.id, saleDate: '2026-12-07', paymentMode: 'cash',
      tenderedMajor: '5200', lines: [{ productId: prod.product.id, qty: 1, taxRatePct: 0 }],
    }, `cx-pos-${suffix}`);
    expect(posRes.status, await posRes.clone().text()).toBe(201);
    const posJson = (await posRes.json()) as { receipt: { total: number } };

    expect(preview.total).toBe(5200);
    expect(khataDetail.invoice.total).toBe(5200);
    expect(posJson.receipt.total).toBe(5200);

    /* Pack x2 POS applies wholesale rate (10,400) */
    const boxUom = (await (await send(app, 'POST', '/api/inventory/uoms', { code: `B2${suffix.slice(0, 4)}`, name: 'Box of 2' })).json()) as { uom: { id: string } };
    expect((await send(app, 'POST', `/api/inventory/products/${prod.product.id}/uoms`, { uomId: boxUom.uom.id, conversionFactor: 2, salePriceMajor: '11500' })).status).toBe(201);
    const posPackRes = await send(app, 'POST', '/api/pos/checkout', {
      customerId: cust.customer.id, saleDate: '2026-12-07', paymentMode: 'cash',
      tenderedMajor: '10400', lines: [{ productId: prod.product.id, uomId: boxUom.uom.id, qty: 1, taxRatePct: 0 }],
    }, `cx-pos-pack-${suffix}`);
    expect(posPackRes.status, await posPackRes.clone().text()).toBe(201);
    const posPackJson = (await posPackRes.json()) as { receipt: { total: number; items: Array<{ qtyBase: number }> } };

    expect(posPackJson.receipt.total).toBe(10400);
    expect(posPackJson.receipt.items[0]?.qtyBase).toBe(2);
  });
});
