import { describe, expect, it } from 'vitest';
import { createDb, purchaseOrders, stockLots, supplierBills, withTenantTx } from '@tallymatic/db';
import { eq } from 'drizzle-orm';
import { createApp } from '../app.js';
import { todayIsoDate } from '../infra/tenant-context.js';
import { getAccountingStatements } from '../modules/ledger/accounting.query.js';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { createBusinessUnit } from '../modules/masters/business-unit-masters.service.js';
import { createProduct } from '../modules/masters/product-masters.service.js';
import { createSupplier } from '../modules/masters/supplier-masters.service.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tallymatic_admin@127.0.0.1:5435/tallymatic';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tallymatic_app:tallymatic_app_dev@127.0.0.1:5435/tallymatic';

describe.skipIf(!process.env.RUN_PG_TESTS)('Wave 1 Slice 1.2 — Purchases, Dual-Clock Lots, VPW & VC', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('tracks 3-way PO qty, creates dual-clock lots on VI, blocks overbilling, settles with VPW + VC, and balances TB', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const tenant = await bootstrapTenantOrg(adminDb, { name: `Purchases ${suffix}`, slug: `po-${suffix}` });
    const ownerId = await ensureOrgOwnerUser(adminDb, tenant.org.id, `po-${suffix}@tallymatic.pk`);

    const { businessUnit } = await createBusinessUnit(appDb, {
      organizationId: tenant.org.id,
      code: 'BAT',
      name: 'Batteries',
      colorHex: '#0EA5E9',
      priorityRank: 1,
      isDefault: true,
    });
    const { supplier } = await createSupplier(appDb, {
      organizationId: tenant.org.id,
      businessName: 'Phoenix Battery Factory',
      termDays: 30,
      defaultSupplierWarrantyDays: 90,
      isTaxFiler: true,
    });
    const { product } = await createProduct(appDb, {
      organizationId: tenant.org.id,
      name: 'Tubular Battery 230Ah',
      productType: 'stock',
      defaultBusinessUnitId: businessUnit.id,
      salePriceMajor: '45000.00',
      purchaseCostMajor: '35000.00',
      lowStockThreshold: 2,
      trackLots: true,
      trackSerials: false,
      trackShelfExpiry: true,
      defaultShelfLifeDays: 180,
      defaultSupplierWarrantyDays: 90,
      defaultCustomerWarrantyDays: 30,
      warrantyCapPolicy: 'capped_by_supplier',
      supplierWarrantyBufferDays: 3,
    });

    const app = createApp({
      db: appDb,
      adminDb,
      resolveSession: async () => ({
        organizationId: tenant.org.id,
        actorId: ownerId,
        actorRole: 'owner',
        canOverrideWarranty: true,
      }),
    });

    /* 1. Create PO for 10 units */
    const poRes = await app.request('/api/purchases/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        supplierId: supplier.id,
        orderDate: today,
        lines: [{ productId: product.id, qty: 10, unitCostMajor: '35000.00' }],
      }),
    });
    expect(poRes.status, await poRes.clone().text()).toBe(201);
    const poJson = (await poRes.json()) as { purchaseOrder: { id: string; status: string } };
    expect(poJson.purchaseOrder.status).toBe('approved');

    /* 2. Partial Supplier Bill for 6 units -> PO stays partially_fulfilled & creates dual-clock lot */
    const vi1Res = await app.request('/api/purchases/bills', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `vi1-${suffix}` },
      body: JSON.stringify({
        supplierId: supplier.id,
        sourcePoId: poJson.purchaseOrder.id,
        billDate: today,
        lines: [{ productId: product.id, qty: 6, unitCostMajor: '35000.00', lotCode: 'BAT-LOT-A' }],
      }),
    });
    expect(vi1Res.status, await vi1Res.clone().text()).toBe(201);
    const vi1Json = (await vi1Res.json()) as { bill: { id: string; totalMinor: string } };
    expect(vi1Json.bill.totalMinor).toBe('21000000');

    const [poAfter1] = await withTenantTx(appDb, tenant.org.id, (tx) =>
      tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, poJson.purchaseOrder.id))
    );
    expect(poAfter1?.status).toBe('partially_fulfilled');

    const lots = await withTenantTx(appDb, tenant.org.id, (tx) =>
      tx.select().from(stockLots).where(eq(stockLots.lotCode, 'BAT-LOT-A'))
    );
    expect(lots.length).toBe(1);
    expect(lots[0]?.supplierWarrantyUntil).toBeTruthy();
    expect(lots[0]?.shelfExpiryDate).toBeTruthy();

    /* 3. Overbilling (5 > 4 remaining) rejected without explicit allowOverbilling */
    const overRes = await app.request('/api/purchases/bills', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        supplierId: supplier.id,
        sourcePoId: poJson.purchaseOrder.id,
        billDate: today,
        lines: [{ productId: product.id, qty: 5, unitCostMajor: '35000.00' }],
      }),
    });
    expect(overRes.status).toBe(400);

    /* 4. Bill remaining 4 units -> PO transitions to fulfilled */
    const vi2Res = await app.request('/api/purchases/bills', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        supplierId: supplier.id,
        sourcePoId: poJson.purchaseOrder.id,
        billDate: today,
        lines: [{ productId: product.id, qty: 4, unitCostMajor: '35000.00', lotCode: 'BAT-LOT-B' }],
      }),
    });
    expect(vi2Res.status).toBe(201);

    const [poAfter2] = await withTenantTx(appDb, tenant.org.id, (tx) =>
      tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, poJson.purchaseOrder.id))
    );
    expect(poAfter2?.status).toBe('fulfilled');

    /* 5. Pay supplier with Cash (200,000) + WHT (10,000) -> VPW settles Bill 1 completely */
    const payRes = await app.request('/api/purchases/payments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `vpw-${suffix}` },
      body: JSON.stringify({
        supplierId: supplier.id,
        billId: vi1Json.bill.id,
        paymentDate: today,
        amountMajor: '200000.00',
        whtMajor: '10000.00',
        whtRateCode: 'WHT-4.5',
        bankAccountCode: NOMINAL_CODES.CURRENT_BANK,
      }),
    });
    expect(payRes.status, await payRes.clone().text()).toBe(201);
    const payJson = (await payRes.json()) as { payment: { docType: string } };
    expect(payJson.payment.docType).toBe('VPW');

    const [bill1After] = await withTenantTx(appDb, tenant.org.id, (tx) =>
      tx.select().from(supplierBills).where(eq(supplierBills.id, vi1Json.bill.id))
    );
    expect(bill1After?.status).toBe('paid');
    expect(bill1After?.balanceDueMinor).toBe(0n);

    /* 6. Return 1 defective unit via VC -> reduces stock & Creditors cleanly */
    const vcRes = await app.request('/api/purchases/credits', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        supplierId: supplier.id,
        creditDate: today,
        productId: product.id,
        qty: 1,
        reason: 'Damaged terminal on arrival',
      }),
    });
    expect(vcRes.status, await vcRes.clone().text()).toBe(201);

    /* 7. SQL Trial Balance must be strictly balanced */
    const statements = await getAccountingStatements(appDb, tenant.org.id, 'accrual');
    expect(statements.trialBalance.isBalanced).toBe(true);
    expect(statements.trialBalance.totalGrossDebit).toBe(statements.trialBalance.totalGrossCredit);
  });
});
