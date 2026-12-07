import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { claims, costLayerConsumptions, createDb, inventoryCostLayers, salesInvoiceLines, stockLots, withTenantTx } from '@tallymatic/db';
import { createApp } from '../app.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';
import { seedDemoShopSubscription } from '../modules/tenant/seed-demo-subscription.helper.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tallymatic_admin@127.0.0.1:5435/tallymatic';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tallymatic_app:tallymatic_app_dev@127.0.0.1:5435/tallymatic';

function send(app: ReturnType<typeof createApp>, method: 'GET' | 'POST', path: string, body?: unknown, key?: string) {
  return app.request(path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(key ? { 'Idempotency-Key': key } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Null Split Warranty Snapshots & Fractional Carrying-Cost Conservation', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('preserves null split warranties across SI and SO->GDN->SI and conserves fractional carrying cost', async () => {
    const suffix = `${Date.now().toString().slice(-6)}nw`;
    const { org } = await bootstrapTenantOrg(adminDb, { name: `NullWarr ${suffix}`, slug: `nw-${suffix}` });
    const ownerId = await ensureOrgOwnerUser(adminDb, org.id, `nw-${suffix}@tallymatic.pk`);

    await seedDemoShopSubscription(adminDb, org.id);

    const app = createApp({
      db: appDb, adminDb,
      resolveSession: async () => ({
        organizationId: org.id, actorId: ownerId, actorRole: 'owner',
        canOverrideWarranty: true, isOrgAdmin: true,
      }),
    });

    expect((await send(app, 'POST', '/api/masters/business-units', { code: 'MOB', name: 'Mobiles', priorityRank: 1 })).status).toBe(201);
    const sup = (await (await send(app, 'POST', '/api/masters/suppliers', { businessName: `Sup ${suffix}`, termDays: 30 })).json()) as { supplier: { id: string } };
    const cust = (await (await send(app, 'POST', '/api/masters/customers', { businessName: `Buyer ${suffix}`, termDays: 15 })).json()) as { customer: { id: string } };
    const lotFixedProd = (await (await send(app, 'POST', '/api/masters/products', {
      name: `LotFixed ${suffix}`, productType: 'stock', salePriceMajor: '5000', purchaseCostMajor: '1000',
      warrantyCapPolicy: 'lot_fixed', preferredSupplierId: sup.supplier.id,
    })).json()) as { product: { id: string } };

    /* 1. Direct SI: covered A, expired B */
    expect((await send(app, 'POST', '/api/purchases/bills', {
      supplierId: sup.supplier.id, billDate: '2026-10-01', dueDate: '2026-11-01',
      lines: [{ productId: lotFixedProd.product.id, qty: 1, unitCostMajor: '1000', lotCode: `COV-A-${suffix}`, supplierWarrantyUntil: '2027-06-01' }],
    }, `nw-va1-${suffix}`)).status).toBe(201);
    expect((await send(app, 'POST', '/api/purchases/bills', {
      supplierId: sup.supplier.id, billDate: '2026-10-02', dueDate: '2026-11-02',
      lines: [{ productId: lotFixedProd.product.id, qty: 1, unitCostMajor: '1000', lotCode: `EXP-B-${suffix}`, supplierWarrantyUntil: '2026-10-15' }],
    }, `nw-vb1-${suffix}`)).status).toBe(201);

    const si1 = (await (await send(app, 'POST', '/api/sales/invoices', {
      customerId: cust.customer.id, invoiceDate: '2026-11-01',
      lines: [{ productId: lotFixedProd.product.id, qty: 2, unitPriceMajor: '5000', taxRatePct: 0 }],
    }, `nw-si1-${suffix}`)).json()) as { invoiceId: string };
    const line1Id = ((await (await send(app, 'GET', `/api/sales/invoices/${si1.invoiceId}/detail`)).json()) as { lines: Array<{ id: string }> }).lines[0]?.id ?? '';

    const cons1 = await withTenantTx(appDb, org.id, (tx) =>
      tx.select().from(costLayerConsumptions).where(eq(costLayerConsumptions.invoiceLineId, line1Id))
    );
    const c1s0 = cons1.find((c) => c.allocationSeq === 0);
    const c1s1 = cons1.find((c) => c.allocationSeq === 1);

    expect(c1s0?.warrantySnapshotCaptured).toBe(true);
    expect(c1s0?.claimExpiresAt).toBe('2027-06-01');
    expect(c1s1?.warrantySnapshotCaptured).toBe(true);
    expect(c1s1?.claimExpiresAt).toBeNull();
    expect(c1s1?.lotSupplierWarrantyUntil).toBe('2026-10-15');

    /* Return A, claim uncovered B -> WARRANTY_EXPIRED */
    expect((await send(app, 'POST', '/api/sales/credits', {
      invoiceId: si1.invoiceId, creditDate: '2026-11-05', restockType: 'good_stock',
      lines: [{ productId: lotFixedProd.product.id, invoiceLineId: line1Id, qty: 1 }],
    }, `nw-sc1-${suffix}`)).status).toBe(201);

    const clm1 = await send(app, 'POST', '/api/claims', {
      customerId: cust.customer.id, invoiceId: si1.invoiceId, invoiceLineId: line1Id,
      claimDate: '2026-12-15', qty: 1, resolution: 'invoice_credit', reason: 'Uncovered Lot B',
    }, `nw-clm1-${suffix}`);
    expect(clm1.status).toBe(400);
    expect(((await clm1.json()) as { code?: string }).code).toBe('WARRANTY_EXPIRED');

    /* 2. SO->GDN->SI: covered A, undated B */
    expect((await send(app, 'POST', '/api/purchases/bills', {
      supplierId: sup.supplier.id, billDate: '2026-10-03', dueDate: '2026-11-03',
      lines: [{ productId: lotFixedProd.product.id, qty: 1, unitCostMajor: '1000', lotCode: `GDN-A-${suffix}`, supplierWarrantyUntil: '2027-06-01' }],
    }, `nw-va2-${suffix}`)).status).toBe(201);
    expect((await send(app, 'POST', '/api/purchases/bills', {
      supplierId: sup.supplier.id, billDate: '2026-10-04', dueDate: '2026-11-04',
      lines: [{ productId: lotFixedProd.product.id, qty: 1, unitCostMajor: '1000', lotCode: `GDN-B-${suffix}` }],
    }, `nw-vb2-${suffix}`)).status).toBe(201);

    const so = (await (await send(app, 'POST', '/api/sales/pipeline', {
      docType: 'SO', customerId: cust.customer.id, docDate: '2026-10-30',
      lines: [{ productId: lotFixedProd.product.id, qty: 2, unitPriceMajor: '5000', taxRatePct: 0 }],
    }, `nw-so-${suffix}`)).json()) as { document: { id: string } };
    expect((await send(app, 'POST', `/api/sales/orders/${so.document.id}/dispatch`, { docDate: '2026-10-31' })).status).toBe(201);
    const si2 = (await (await send(app, 'POST', `/api/sales/orders/${so.document.id}/invoice`, { invoiceDate: '2026-11-01' }, `nw-si2-${suffix}`)).json()) as { invoiceId: string };
    const line2Id = ((await (await send(app, 'GET', `/api/sales/invoices/${si2.invoiceId}/detail`)).json()) as { lines: Array<{ id: string }> }).lines[0]?.id ?? '';

    const cons2 = await withTenantTx(appDb, org.id, (tx) =>
      tx.select().from(costLayerConsumptions).where(eq(costLayerConsumptions.invoiceLineId, line2Id))
    );
    const c2s0 = cons2.find((c) => c.allocationSeq === 0);
    const c2s1 = cons2.find((c) => c.allocationSeq === 1);

    expect(c2s0?.warrantySnapshotCaptured).toBe(true);
    expect(c2s0?.claimExpiresAt).toBe('2027-06-01');
    expect(c2s1?.warrantySnapshotCaptured).toBe(true);
    expect(c2s1?.claimExpiresAt).toBeNull();
    expect(c2s1?.lotSupplierWarrantyUntil).toBeNull();

    /* Reject spanning claim across covered + undated lots */
    const spanClm = await send(app, 'POST', '/api/claims', {
      customerId: cust.customer.id, invoiceId: si2.invoiceId, invoiceLineId: line2Id,
      claimDate: '2026-12-15', qty: 2, resolution: 'invoice_credit', reason: 'Spanning covered + undated',
    }, `nw-span-${suffix}`);
    expect(spanClm.status).toBe(400);
    expect(((await spanClm.json()) as { code?: string }).code).toBe('MULTI_SUPPLIER_SPLIT_CLAIM');

    /* Return A, claim undated B -> WARRANTY_EXPIRED */
    expect((await send(app, 'POST', '/api/sales/credits', {
      invoiceId: si2.invoiceId, creditDate: '2026-11-05', restockType: 'good_stock',
      lines: [{ productId: lotFixedProd.product.id, invoiceLineId: line2Id, qty: 1 }],
    }, `nw-sc2-${suffix}`)).status).toBe(201);

    const clm2 = await send(app, 'POST', '/api/claims', {
      customerId: cust.customer.id, invoiceId: si2.invoiceId, invoiceLineId: line2Id,
      claimDate: '2026-12-15', qty: 1, resolution: 'invoice_credit', reason: 'Undated Lot B',
    }, `nw-clm2-${suffix}`);
    expect(clm2.status).toBe(400);
    expect(((await clm2.json()) as { code?: string }).code).toBe('WARRANTY_EXPIRED');

    /* 3. Three fractional SCs conserve exact 2 minor */
    const fracProd = (await (await send(app, 'POST', '/api/masters/products', {
      name: `FracSKU ${suffix}`, productType: 'stock', salePriceMajor: '10', purchaseCostMajor: '0.02',
      warrantyCapPolicy: 'none', preferredSupplierId: sup.supplier.id,
    })).json()) as { product: { id: string } };

    expect((await send(app, 'POST', '/api/purchases/bills', {
      supplierId: sup.supplier.id, billDate: '2026-11-01', dueDate: '2026-12-01',
      lines: [{ productId: fracProd.product.id, qty: 1, unitCostMajor: '0.02', lotCode: `FRAC-${suffix}` }],
    }, `nw-vf-${suffix}`)).status).toBe(201);
    const si3 = (await (await send(app, 'POST', '/api/sales/invoices', {
      customerId: cust.customer.id, invoiceDate: '2026-11-02',
      lines: [{ productId: fracProd.product.id, qty: 1, unitPriceMajor: '10', taxRatePct: 0 }],
    }, `nw-si3-${suffix}`)).json()) as { invoiceId: string };
    const line3Id = ((await (await send(app, 'GET', `/api/sales/invoices/${si3.invoiceId}/detail`)).json()) as { lines: Array<{ id: string }> }).lines[0]?.id ?? '';

    for (const [idx, qty] of [0.3333, 0.3333, 0.3334].entries()) {
      expect((await send(app, 'POST', '/api/sales/credits', {
        invoiceId: si3.invoiceId, creditDate: '2026-11-03', restockType: 'good_stock',
        lines: [{ productId: fracProd.product.id, invoiceLineId: line3Id, qty }],
      }, `nw-scf-${idx}-${suffix}`)).status).toBe(201);
    }

    const [fracLayers, fracLots, fracInvLine] = await withTenantTx(appDb, org.id, (tx) => Promise.all([
      tx.select().from(inventoryCostLayers).where(eq(inventoryCostLayers.productId, fracProd.product.id)),
      tx.select().from(stockLots).where(eq(stockLots.productId, fracProd.product.id)),
      tx.select().from(salesInvoiceLines).where(eq(salesInvoiceLines.id, line3Id)),
    ]));
    const scLayers = fracLayers.filter((l) => l.sourceType === 'SC');
    const scLots = fracLots.filter((l) => l.sourceDocType === 'SC');

    expect([scLayers.length, scLots.length]).toEqual([3, 3]);
    expect(scLayers.reduce((s, l) => s + (l.remainingCostMinor ?? 0n), 0n)).toBe(2n);
    expect(scLayers.reduce((s, l) => s + Number(l.qtyRemainingBase), 0)).toBeCloseTo(1, 4);
    expect(scLots.reduce((s, l) => s + Number(l.qtyRemainingBase), 0)).toBeCloseTo(1, 4);
    expect(Number(fracInvLine[0]?.creditedQtyBase ?? 0)).toBeCloseTo(1, 4);

    /* 4. Fractional claims preserve 0-cost quarantine RMA */
    const rmaProd = (await (await send(app, 'POST', '/api/masters/products', {
      name: `FracRma ${suffix}`, productType: 'stock', salePriceMajor: '10', purchaseCostMajor: '0.02',
      warrantyCapPolicy: 'capped_by_supplier', defaultCustomerWarrantyDays: 90, defaultSupplierWarrantyDays: 180, preferredSupplierId: sup.supplier.id,
    })).json()) as { product: { id: string } };
    expect((await send(app, 'POST', '/api/purchases/bills', {
      supplierId: sup.supplier.id, billDate: '2026-11-01', dueDate: '2026-12-01',
      lines: [{ productId: rmaProd.product.id, qty: 1, unitCostMajor: '0.02', lotCode: `RM-${suffix}`, supplierWarrantyUntil: '2027-06-01' }],
    }, `nw-vr-${suffix}`)).status).toBe(201);
    const si4 = (await (await send(app, 'POST', '/api/sales/invoices', {
      customerId: cust.customer.id, invoiceDate: '2026-11-02',
      lines: [{ productId: rmaProd.product.id, qty: 1, unitPriceMajor: '10', taxRatePct: 0 }],
    }, `nw-si4-${suffix}`)).json()) as { invoiceId: string };
    const line4Id = ((await (await send(app, 'GET', `/api/sales/invoices/${si4.invoiceId}/detail`)).json()) as { lines: Array<{ id: string }> }).lines[0]?.id ?? '';
    const rmaClaimIds: string[] = [];

    for (const [idx, qty] of [0.3333, 0.3333, 0.3334].entries()) {
      const res = await send(app, 'POST', '/api/claims', {
        customerId: cust.customer.id, invoiceId: si4.invoiceId, invoiceLineId: line4Id,
        claimDate: '2026-11-05', qty, resolution: 'invoice_credit', reason: `Frac claim ${idx}`,
      }, `nw-rc-${idx}-${suffix}`);
      expect(res.status, await res.clone().text()).toBe(201);
      rmaClaimIds.push(((await res.json()) as { claimId: string }).claimId);
    }

    const [rmaClaims, rmaLots] = await withTenantTx(appDb, org.id, (tx) => Promise.all([
      tx.select().from(claims).where(eq(claims.sourceInvoiceLineId, line4Id)),
      tx.select().from(stockLots).where(eq(stockLots.productId, rmaProd.product.id)),
    ]));
    const qLots = rmaLots.filter((l) => l.sourceDocType === 'CLM');
    const zeroClaim = rmaClaims.find((c) => c.carryingCostMinor === 0n);

    expect(rmaClaims.every((c) => c.claimStatus === 'approved' && Boolean(c.quarantineLotId))).toBe(true);
    expect([rmaClaims.reduce((s, c) => s + c.carryingCostMinor, 0n), qLots.length, zeroClaim?.id]).toEqual([2n, 3, rmaClaimIds[1]]);
    expect(qLots.reduce((s, l) => s + Number(l.qtyRemainingBase), 0)).toBeCloseTo(1, 4);

    const settleRes = await send(app, 'POST', '/api/claims/settle-rma', {
      claimId: zeroClaim?.id, settledDate: '2026-11-10', outcome: 'supplier_replacement', notes: 'Zero-cost fractional swap',
    }, `nw-settle-${suffix}`);
    expect(settleRes.status, await settleRes.clone().text()).toBe(200);
    const postLots = await withTenantTx(appDb, org.id, (tx) => tx.select().from(stockLots).where(eq(stockLots.productId, rmaProd.product.id)));

    expect(Number(postLots.find((l) => l.id === zeroClaim?.quarantineLotId)?.qtyRemainingBase ?? -1)).toBe(0);
    expect(Number(postLots.find((l) => l.lotCode.startsWith('RMA-REPL-'))?.qtyRemainingBase ?? 0)).toBeCloseTo(0.3333, 4);
  });
});
