import { describe, expect, it } from 'vitest';
import { createDb } from '@tezaccount/db';
import { createApp } from '../app.js';
import { todayIsoDate, type ActorRole } from '../infra/tenant-context.js';
import { getAccountingStatements } from '../modules/ledger/accounting.query.js';
import { createBusinessUnit } from '../modules/masters/business-unit-masters.service.js';
import { createCustomer } from '../modules/masters/customer-masters.service.js';
import { createProduct } from '../modules/masters/product-masters.service.js';
import { createSupplier } from '../modules/masters/supplier-masters.service.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tezaccount_admin@127.0.0.1:5435/tezaccount';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tezaccount_app:tezaccount_app_dev@127.0.0.1:5435/tezaccount';

function sendJson(app: ReturnType<typeof createApp>, method: string, path: string, body: unknown) {
  return app.request(path, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe.skipIf(!process.env.RUN_PG_TESTS)('POS Credit Toggle, Multi-Division Cash Return & SO Credit Guards', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('enforces allowPosCreditSales, multi-division cash return, and SO positive vs zero limit rules', async () => {
    const sfx = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const { org } = await bootstrapTenantOrg(adminDb, { name: `PosPol ${sfx}`, slug: `pospol-${sfx}` });
    const ownerId = await ensureOrgOwnerUser(adminDb, org.id, `pospol-${sfx}@tezaccount.pk`);
    let actorRole: ActorRole = 'owner';
    let isOrgAdmin = true;
    const app = createApp({
      db: appDb, adminDb,
      resolveSession: async () => ({
        organizationId: org.id, actorId: ownerId, actorRole, canOverrideWarranty: true, isOrgAdmin,
      }),
    });

    const [{ businessUnit: unitA }, { businessUnit: unitB }, { supplier }] = await Promise.all([
      createBusinessUnit(appDb, { organizationId: org.id, code: 'DIVA', name: 'Division A', colorHex: '#0F766E', priorityRank: 1, isDefault: true }),
      createBusinessUnit(appDb, { organizationId: org.id, code: 'DIVB', name: 'Division B', colorHex: '#2563EB', priorityRank: 2, isDefault: false }),
      createSupplier(appDb, { organizationId: org.id, businessName: 'Multi Sup', termDays: 30, defaultSupplierWarrantyDays: 90, isTaxFiler: true }),
    ]);
    const [{ customer: zeroLimitCust }, { customer: cappedCust }] = await Promise.all([
      createCustomer(appDb, { organizationId: org.id, businessName: 'Zero Limit Buyer', termDays: 15, creditLimitMajor: '0', defaultDiscountPct: 0, isTaxFiler: false }),
      createCustomer(appDb, { organizationId: org.id, businessName: 'Capped Buyer', termDays: 15, creditLimitMajor: '500', defaultDiscountPct: 0, isTaxFiler: false }),
    ]);
    const [{ product: prodA }, { product: prodB }] = await Promise.all([
      createProduct(appDb, {
        organizationId: org.id, name: 'Unit A Item', productType: 'stock', defaultBusinessUnitId: unitA.id,
        salePriceMajor: 1000, purchaseCostMajor: 600, lowStockThreshold: 2, trackLots: true, trackSerials: false,
        trackShelfExpiry: false, warrantyCapPolicy: 'capped_by_supplier', supplierWarrantyBufferDays: 0,
      }),
      createProduct(appDb, {
        organizationId: org.id, name: 'Unit B Item', productType: 'stock', defaultBusinessUnitId: unitB.id,
        salePriceMajor: 2000, purchaseCostMajor: 1200, lowStockThreshold: 2, trackLots: true, trackSerials: false,
        trackShelfExpiry: false, warrantyCapPolicy: 'capped_by_supplier', supplierWarrantyBufferDays: 0,
      }),
    ]);

    expect((await sendJson(app, 'POST', '/api/purchases/bills', {
      supplierId: supplier.id, billDate: '2026-01-01',
      lines: [
        { productId: prodA.id, qty: 20, unitCostMajor: 600, taxRatePct: 0 },
        { productId: prodB.id, qty: 20, unitCostMajor: 1200, taxRatePct: 0 },
      ],
    })).status).toBe(201);

    /* 1) Manager cannot toggle allowPosCreditSales; owner disables POS credit, blocking POS credit while keeping cash POS open */
    actorRole = 'manager';
    isOrgAdmin = false;
    expect((await sendJson(app, 'PUT', '/api/settings/smart', { preferences: { allowPosCreditSales: false } })).status).toBe(403);

    actorRole = 'owner';
    isOrgAdmin = true;
    expect((await sendJson(app, 'PUT', '/api/settings/smart', { preferences: { allowPosCreditSales: false } })).status).toBe(200);

    const blockedPosCredit = await sendJson(app, 'POST', '/api/pos/checkout', {
      customerId: zeroLimitCust.id, saleDate: today, saleType: 'credit', paymentMode: 'cash',
      lines: [{ productId: prodA.id, qty: 1 }],
    });
    expect(blockedPosCredit.status).toBe(403);
    expect(((await blockedPosCredit.json()) as { code: string }).code).toBe('POS_CREDIT_DISABLED');

    expect((await sendJson(app, 'POST', '/api/pos/checkout', {
      customerId: zeroLimitCust.id, saleDate: today, saleType: 'paid', paymentMode: 'cash', tenderedMajor: '1000',
      lines: [{ productId: prodA.id, qty: 1 }],
    })).status).toBe(201);

    expect((await sendJson(app, 'PUT', '/api/settings/smart', { preferences: { allowPosCreditSales: true } })).status).toBe(200);
    expect((await sendJson(app, 'POST', '/api/pos/checkout', {
      customerId: zeroLimitCust.id, saleDate: today, saleType: 'credit', paymentMode: 'cash',
      lines: [{ productId: prodA.id, qty: 1 }],
    })).status).toBe(201);

    /* 2) Multi-division combined invoice: pay Unit A only, return Unit A for cash refund while Unit B remains unpaid */
    const multiInvRes = await sendJson(app, 'POST', '/api/sales/invoices', {
      customerId: zeroLimitCust.id, invoiceDate: '2026-01-10',
      lines: [
        { productId: prodA.id, qty: 1, unitPriceMajor: 1000, taxRatePct: 0 },
        { productId: prodB.id, qty: 1, unitPriceMajor: 2000, taxRatePct: 0 },
      ],
    });
    expect(multiInvRes.status).toBe(201);
    const multiInvId = ((await multiInvRes.json()) as { invoiceId: string }).invoiceId;

    const payUnitA = await sendJson(app, 'POST', '/api/sales/tranches', {
      customerId: zeroLimitCust.id, invoiceId: multiInvId, paymentDate: '2026-01-11',
      amountMajor: '1000', paymentMode: 'cash', allocationMode: 'priority_waterfall',
    });
    expect(payUnitA.status).toBe(201);

    const scMulti = await sendJson(app, 'POST', '/api/sales/credits', {
      invoiceId: multiInvId, creditDate: '2026-01-12', restockType: 'good_stock', refundMode: 'cash_refund',
      lines: [{ productId: prodA.id, qty: 1 }],
    });
    expect(scMulti.status).toBe(201);
    const scMultiBody = (await scMulti.json()) as { credit: { cashRefunded: number; invoiceBalanceDue: number; refundVoucherNo: string | null } };
    expect(scMultiBody.credit.cashRefunded).toBe(1000);
    expect(scMultiBody.credit.invoiceBalanceDue).toBe(2000);
    expect(scMultiBody.credit.refundVoucherNo).toBeTruthy();

    const [accrualStmt, cashStmt] = await Promise.all([
      getAccountingStatements(appDb, org.id, 'accrual'),
      getAccountingStatements(appDb, org.id, 'cash'),
    ]);
    expect(accrualStmt.trialBalance.isBalanced).toBe(true);
    expect(cashStmt.trialBalance.isBalanced).toBe(true);

    /* 3) Dispatched SO->SI: skips zero-limit block under block_credit, but STILL enforces positive credit limit */
    expect((await sendJson(app, 'PUT', '/api/settings/smart', { preferences: { zeroCreditLimitPolicy: 'block_credit' } })).status).toBe(200);

    const soZeroRes = await sendJson(app, 'POST', '/api/sales/pipeline', {
      docType: 'SO', customerId: zeroLimitCust.id, docDate: '2026-01-15',
      lines: [{ productId: prodA.id, qty: 1, unitPriceMajor: 1000 }],
    });
    const soZeroId = ((await soZeroRes.json()) as { document: { id: string } }).document.id;
    expect((await sendJson(app, 'POST', `/api/sales/orders/${soZeroId}/dispatch`, { docDate: '2026-01-15' })).status).toBe(201);
    expect((await sendJson(app, 'POST', `/api/sales/orders/${soZeroId}/invoice`, { invoiceDate: '2026-01-15' })).status).toBe(201);

    const soCapRes = await sendJson(app, 'POST', '/api/sales/pipeline', {
      docType: 'SO', customerId: cappedCust.id, docDate: '2026-01-15',
      lines: [{ productId: prodA.id, qty: 1, unitPriceMajor: 1000 }],
    });
    const soCapId = ((await soCapRes.json()) as { document: { id: string } }).document.id;
    expect((await sendJson(app, 'POST', `/api/sales/orders/${soCapId}/dispatch`, { docDate: '2026-01-15' })).status).toBe(201);
    const cappedInv = await sendJson(app, 'POST', `/api/sales/orders/${soCapId}/invoice`, { invoiceDate: '2026-01-15' });
    expect(cappedInv.status).toBe(400);
    expect(((await cappedInv.json()) as { code: string }).code).toBe('CREDIT_LIMIT_EXCEEDED');

    /* 4) Standalone customer receipt rejects future payment date */
    const futurePay = await sendJson(app, 'POST', '/api/sales/tranches', {
      customerId: zeroLimitCust.id, paymentDate: '2099-01-01', amountMajor: '100', paymentMode: 'cash',
    });
    expect(futurePay.status).toBe(400);
    expect(((await futurePay.json()) as { code: string }).code).toBe('FUTURE_PAYMENT_DATE');
  });
});
