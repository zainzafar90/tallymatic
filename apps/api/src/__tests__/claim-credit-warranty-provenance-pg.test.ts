import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { claims, costLayerConsumptions, createDb, inventoryCostLayers, orgMemberPolicies, products, withTenantTx } from '@tezaccount/db';
import { createApp } from '../app.js';
import type { ActorRole } from '../infra/tenant-context.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';
import { seedDemoShopSubscription } from '../modules/tenant/seed-demo-subscription.helper.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tezaccount_admin@127.0.0.1:5435/tezaccount';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tezaccount_app:tezaccount_app_dev@127.0.0.1:5435/tezaccount';

function send(app: ReturnType<typeof createApp>, method: 'GET' | 'POST' | 'PUT' | 'PATCH', path: string, body?: unknown, key?: string) {
  return app.request(path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(key ? { 'Idempotency-Key': key } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Tax Cost Privacy, Durable Claim/Credit Allocation Sequence & Immutable Sale-Time Warranty Overrides', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('blocks tax cost leaks, prevents Claim/SC double-allocation even with inverted UUIDs, and preserves sale-time warranty overrides', async () => {
    const suffix = `${Date.now().toString().slice(-6)}cw`;
    const { org } = await bootstrapTenantOrg(adminDb, { name: `Prov Shop ${suffix}`, slug: `cw-${suffix}` });
    const ownerId = await ensureOrgOwnerUser(adminDb, org.id, `cw-${suffix}@tezaccount.pk`);

    await seedDemoShopSubscription(adminDb, org.id);

    let role: ActorRole = 'owner';
    const app = createApp({
      db: appDb, adminDb,
      resolveSession: async () => ({
        organizationId: org.id, actorId: ownerId, actorRole: role,
        canOverrideWarranty: role === 'owner' || role === 'manager', isOrgAdmin: role === 'owner',
      }),
    });

    /* 1. Block tax & WHT reports for cost-hidden actors */
    for (const testRole of ['clerk', 'manager'] as const) {
      role = testRole;

      if (testRole === 'manager') {
        await adminDb.update(orgMemberPolicies).set({ hideCostAndMargin: true }).where(eq(orgMemberPolicies.userId, ownerId));
      }

      expect((await send(app, 'POST', '/api/reports/run', { engineId: 'tax_compliance', presetName: 'GST Return Summary', basis: 'accrual' })).status).toBe(403);
      expect((await send(app, 'POST', '/api/reports/run', { engineId: 'tax_compliance', presetName: 'Annexure J — Finished Products Stock Statement (IRIS)', basis: 'accrual' })).status).toBe(403);
      expect((await send(app, 'POST', '/api/reports/export', { engineId: 'tax_compliance', presetName: 'GST Return Summary', basis: 'accrual', format: 'csv' })).status).toBe(403);
      expect((await send(app, 'POST', '/api/reports/run', { engineId: 'wht_compliance', basis: 'accrual' })).status).toBe(403);
    }

    await adminDb.update(orgMemberPolicies).set({ hideCostAndMargin: false }).where(eq(orgMemberPolicies.userId, ownerId));
    role = 'owner';

    expect((await send(app, 'POST', '/api/masters/business-units', { code: 'MOB', name: 'Mobiles', priorityRank: 1 })).status).toBe(201);
    const supA = (await (await send(app, 'POST', '/api/masters/suppliers', { businessName: `SupA ${suffix}`, termDays: 30 })).json()) as { supplier: { id: string } };
    const supB = (await (await send(app, 'POST', '/api/masters/suppliers', { businessName: `SupB ${suffix}`, termDays: 30 })).json()) as { supplier: { id: string } };
    const cust = (await (await send(app, 'POST', '/api/masters/customers', { businessName: `Buyer ${suffix}`, termDays: 15 })).json()) as { customer: { id: string } };
    const prod = (await (await send(app, 'POST', '/api/masters/products', {
      name: `DualLot Panel ${suffix}`, productType: 'stock', salePriceMajor: '6000', purchaseCostMajor: '1000',
      warrantyCapPolicy: 'capped_by_supplier', defaultCustomerWarrantyDays: 90, defaultSupplierWarrantyDays: 180,
      preferredSupplierId: supA.supplier.id,
    })).json()) as { product: { id: string } };

    /* 2. Claim -> SC with inverted consumption UUIDs */
    expect((await send(app, 'POST', '/api/purchases/bills', {
      supplierId: supA.supplier.id, billDate: '2026-10-31', dueDate: '2026-12-01',
      lines: [{ productId: prod.product.id, qty: 1, unitCostMajor: '1000', lotCode: `A1-${suffix}`, supplierWarrantyUntil: '2027-03-01' }],
    }, `cw-va1-${suffix}`)).status).toBe(201);
    expect((await send(app, 'POST', '/api/purchases/bills', {
      supplierId: supB.supplier.id, billDate: '2026-11-01', dueDate: '2026-12-02',
      lines: [{ productId: prod.product.id, qty: 1, unitCostMajor: '9000', lotCode: `B1-${suffix}`, supplierWarrantyUntil: '2027-06-01' }],
    }, `cw-vb1-${suffix}`)).status).toBe(201);

    const si1Res = await send(app, 'POST', '/api/sales/invoices', {
      customerId: cust.customer.id, invoiceDate: '2026-11-01',
      lines: [{ productId: prod.product.id, qty: 2, unitPriceMajor: '6000', taxRatePct: 0, customerWarrantyDaysOverride: 30 }],
    }, `cw-si1-${suffix}`);
    expect(si1Res.status).toBe(201);
    const si1 = (await si1Res.json()) as { invoiceId: string };
    const si1Det = (await (await send(app, 'GET', `/api/sales/invoices/${si1.invoiceId}/detail`)).json()) as { lines: Array<{ id: string }> };
    const line1Id = si1Det.lines[0]?.id ?? '';

    /* Invert consumption UUIDs (seq=0 > seq=1) with unique tail */
    const cons1 = await withTenantTx(appDb, org.id, (tx) =>
      tx.select().from(costLayerConsumptions).where(eq(costLayerConsumptions.invoiceLineId, line1Id))
    );
    const rowSeq0 = cons1.find((c) => c.allocationSeq === 0);
    const rowSeq1 = cons1.find((c) => c.allocationSeq === 1);

    expect(rowSeq0?.totalCostMinor).toBe(100000n);
    expect(rowSeq1?.totalCostMinor).toBe(900000n);
    expect(rowSeq0?.claimExpiresAt).toBe('2026-12-01');
    expect(rowSeq1?.claimExpiresAt).toBe('2026-12-01');

    if (rowSeq0 && rowSeq1) {
      const tail = Date.now().toString(16).padStart(12, '0').slice(-12);

      await adminDb.update(costLayerConsumptions).set({ id: `ffffffff-0000-4000-8000-${tail}` }).where(eq(costLayerConsumptions.id, rowSeq0.id));
      await adminDb.update(costLayerConsumptions).set({ id: `00000000-0000-4000-8000-${tail}` }).where(eq(costLayerConsumptions.id, rowSeq1.id));
    }

    /* Claim unit 1 (Lot A @ 1,000) on Nov 15 */
    const clm1 = await send(app, 'POST', '/api/claims', {
      customerId: cust.customer.id, invoiceId: si1.invoiceId, invoiceLineId: line1Id,
      claimDate: '2026-11-15', qty: 1, resolution: 'invoice_credit', approvedAmountMajor: '6000', reason: 'Claim Lot A',
    }, `cw-c1-${suffix}`);
    expect(clm1.status, await clm1.clone().text()).toBe(201);
    const clm1Id = ((await clm1.json()) as { claimId: string }).claimId;
    const clm1Row = (await withTenantTx(appDb, org.id, (tx) => tx.select().from(claims).where(eq(claims.id, clm1Id))))[0];

    expect(clm1Row?.carryingCostMinor).toBe(100000n);

    /* Good-stock SC for remaining unit picks Lot B */
    const sc1 = await send(app, 'POST', '/api/sales/credits', {
      invoiceId: si1.invoiceId, creditDate: '2026-11-16', restockType: 'good_stock', notes: 'Good return Lot B',
      lines: [{ productId: prod.product.id, invoiceLineId: line1Id, qty: 1 }],
    }, `cw-sc1-${suffix}`);
    expect(sc1.status, await sc1.clone().text()).toBe(201);
    const scLayers = await withTenantTx(appDb, org.id, (tx) => tx.select().from(inventoryCostLayers).where(eq(inventoryCostLayers.sourceType, 'SC')));

    expect(scLayers.reduce((s, l) => s + (l.remainingCostMinor ?? 0n), 0n)).toBe(900000n);

    /* 3. Shortened 30d override rejects Lot B on Dec 15 */
    expect((await send(app, 'POST', '/api/purchases/bills', {
      supplierId: supA.supplier.id, billDate: '2026-10-31', dueDate: '2026-12-01',
      lines: [{ productId: prod.product.id, qty: 1, unitCostMajor: '1000', lotCode: `A2-${suffix}`, supplierWarrantyUntil: '2027-03-01' }],
    }, `cw-va2-${suffix}`)).status).toBe(201);
    expect((await send(app, 'POST', '/api/purchases/bills', {
      supplierId: supB.supplier.id, billDate: '2026-11-01', dueDate: '2026-12-02',
      lines: [{ productId: prod.product.id, qty: 1, unitCostMajor: '9000', lotCode: `B2-${suffix}`, supplierWarrantyUntil: '2027-06-01' }],
    }, `cw-vb2-${suffix}`)).status).toBe(201);

    const si2 = (await (await send(app, 'POST', '/api/sales/invoices', {
      customerId: cust.customer.id, invoiceDate: '2026-11-01',
      lines: [{ productId: prod.product.id, qty: 2, unitPriceMajor: '6000', taxRatePct: 0, customerWarrantyDaysOverride: 30 }],
    }, `cw-si2-${suffix}`)).json()) as { invoiceId: string };
    const line2Id = ((await (await send(app, 'GET', `/api/sales/invoices/${si2.invoiceId}/detail`)).json()) as { lines: Array<{ id: string }> }).lines[0]?.id ?? '';

    /* SC returns Lot A; Dec 15 claim rejects 400 */
    expect((await send(app, 'POST', '/api/sales/credits', {
      invoiceId: si2.invoiceId, creditDate: '2026-11-10', restockType: 'good_stock', notes: 'Return first unit',
      lines: [{ productId: prod.product.id, invoiceLineId: line2Id, qty: 1 }],
    }, `cw-sc2-${suffix}`)).status).toBe(201);
    const expiredLotB = await send(app, 'POST', '/api/claims', {
      customerId: cust.customer.id, invoiceId: si2.invoiceId, invoiceLineId: line2Id,
      claimDate: '2026-12-15', qty: 1, resolution: 'invoice_credit', reason: 'Expired 30d override on Lot B',
    }, `cw-exp2-${suffix}`);
    expect(expiredLotB.status).toBe(400);
    expect(((await expiredLotB.json()) as { code?: string }).code).toBe('WARRANTY_EXPIRED');

    /* Reverse SC->Claim with inverted UUIDs picks B */
    const cons2 = await withTenantTx(appDb, org.id, (tx) =>
      tx.select().from(costLayerConsumptions).where(eq(costLayerConsumptions.invoiceLineId, line2Id))
    );
    const r2Seq0 = cons2.find((c) => c.allocationSeq === 0);
    const r2Seq1 = cons2.find((c) => c.allocationSeq === 1);

    if (r2Seq0 && r2Seq1) {
      const revTail = (Date.now() + 7).toString(16).padStart(12, '0').slice(-12);

      await adminDb.update(costLayerConsumptions).set({ id: `fffffffe-0000-4000-8000-${revTail}` }).where(eq(costLayerConsumptions.id, r2Seq0.id));
      await adminDb.update(costLayerConsumptions).set({ id: `00000001-0000-4000-8000-${revTail}` }).where(eq(costLayerConsumptions.id, r2Seq1.id));
    }

    const revClaimB = await send(app, 'POST', '/api/claims', {
      customerId: cust.customer.id, invoiceId: si2.invoiceId, invoiceLineId: line2Id,
      claimDate: '2026-11-20', qty: 1, resolution: 'invoice_credit', approvedAmountMajor: '6000', reason: 'Valid Lot B after SC',
    }, `cw-revb-${suffix}`);
    expect(revClaimB.status, await revClaimB.clone().text()).toBe(201);
    const revClaimId = ((await revClaimB.json()) as { claimId: string }).claimId;
    const revRow = (await withTenantTx(appDb, org.id, (tx) => tx.select().from(claims).where(eq(claims.id, revClaimId))))[0];

    expect(revRow?.supplierId).toBe(supB.supplier.id);
    expect(revRow?.carryingCostMinor).toBe(900000n);

    /* 4. Extended 120d override survives product default shrink */
    expect((await send(app, 'POST', '/api/purchases/bills', {
      supplierId: supA.supplier.id, billDate: '2026-10-31', dueDate: '2026-12-01',
      lines: [{ productId: prod.product.id, qty: 1, unitCostMajor: '1000', lotCode: `A3-${suffix}`, supplierWarrantyUntil: '2027-06-01' }],
    }, `cw-va3-${suffix}`)).status).toBe(201);
    expect((await send(app, 'POST', '/api/purchases/bills', {
      supplierId: supB.supplier.id, billDate: '2026-11-01', dueDate: '2026-12-02',
      lines: [{ productId: prod.product.id, qty: 1, unitCostMajor: '9000', lotCode: `B3-${suffix}`, supplierWarrantyUntil: '2027-06-01' }],
    }, `cw-vb3-${suffix}`)).status).toBe(201);

    const si3 = (await (await send(app, 'POST', '/api/sales/invoices', {
      customerId: cust.customer.id, invoiceDate: '2026-11-01',
      lines: [{ productId: prod.product.id, qty: 2, unitPriceMajor: '6000', taxRatePct: 0, customerWarrantyDaysOverride: 120 }],
    }, `cw-si3-${suffix}`)).json()) as { invoiceId: string };
    const line3Id = ((await (await send(app, 'GET', `/api/sales/invoices/${si3.invoiceId}/detail`)).json()) as { lines: Array<{ id: string }> }).lines[0]?.id ?? '';

    /* Shrink Product default to 7d after sale */
    await adminDb.update(products).set({ defaultCustomerWarrantyDays: 7 }).where(eq(products.id, prod.product.id));
    expect((await send(app, 'POST', '/api/claims', {
      customerId: cust.customer.id, invoiceId: si3.invoiceId, invoiceLineId: line3Id,
      claimDate: '2026-11-20', qty: 1, resolution: 'invoice_credit', approvedAmountMajor: '6000', reason: 'Claim Lot A',
    }, `cw-c3a-${suffix}`)).status).toBe(201);
    const extendedLotB = await send(app, 'POST', '/api/claims', {
      customerId: cust.customer.id, invoiceId: si3.invoiceId, invoiceLineId: line3Id,
      claimDate: '2027-01-15', qty: 1, resolution: 'invoice_credit', approvedAmountMajor: '6000', reason: 'Extended 120d Lot B',
    }, `cw-c3b-${suffix}`);
    expect(extendedLotB.status, await extendedLotB.clone().text()).toBe(201);
  });
});
