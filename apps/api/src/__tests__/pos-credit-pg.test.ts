import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb, customers, invoiceUnitSlices, orgMemberPolicies, salesInvoices, salesReceipts, withTenantTx } from '@tezaccount/db';
import { createApp } from '../app.js';
import { todayIsoDate, type ActorRole } from '../infra/tenant-context.js';
import { getAccountingStatements } from '../modules/ledger/accounting.query.js';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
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

describe.skipIf(!process.env.RUN_PG_TESTS)('POS Credit (Khata) Checkout', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('handles full credit, partial credit, walk-in/inactive/over-tender guards, credit limits, RBAC override, and idempotent replay', async () => {
    const sfx = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const { org } = await bootstrapTenantOrg(adminDb, { name: `PosCr ${sfx}`, slug: `poscr-${sfx}` });
    const ownerId = await ensureOrgOwnerUser(adminDb, org.id, `poscr-${sfx}@tezaccount.pk`);
    let actorRole: ActorRole = 'owner';
    let isOrgAdmin = true;
    let permissions: Record<string, string[]> | undefined;
    const app = createApp({
      db: appDb,
      adminDb,
      resolveSession: async () => ({
        organizationId: org.id, actorId: ownerId, actorRole,
        canOverrideWarranty: actorRole === 'owner' || actorRole === 'manager', isOrgAdmin, permissions,
      }),
    });

    const [{ businessUnit: unitA }, { businessUnit: unitB }, { supplier }] = await Promise.all([
      createBusinessUnit(appDb, { organizationId: org.id, code: 'PNL', name: 'Panels', colorHex: '#0F766E', priorityRank: 1, isDefault: true }),
      createBusinessUnit(appDb, { organizationId: org.id, code: 'BAT', name: 'Batteries', colorHex: '#0369A1', priorityRank: 2, isDefault: false }),
      createSupplier(appDb, { organizationId: org.id, businessName: 'Hub Sup', termDays: 30, defaultSupplierWarrantyDays: 90, isTaxFiler: true }),
    ]);
    const [{ customer: regular }, { customer: walkInCust }, { customer: inactiveCust }] = await Promise.all([
      createCustomer(appDb, { organizationId: org.id, businessName: 'Bilal Traders', termDays: 15, creditLimitMajor: '2000', defaultDiscountPct: 0, isTaxFiler: false }),
      createCustomer(appDb, { organizationId: org.id, businessName: 'Walk-in Cash Counter', termDays: 0, defaultDiscountPct: 0, isTaxFiler: false }),
      createCustomer(appDb, { organizationId: org.id, businessName: 'Dormant Shop', termDays: 15, defaultDiscountPct: 0, isTaxFiler: false }),
    ]);
    await adminDb.update(customers).set({ status: 'inactive' }).where(eq(customers.id, inactiveCust.id));

    const [{ product: pA }, { product: pB }] = await Promise.all([
      createProduct(appDb, {
        organizationId: org.id, name: 'OLED Screen', productType: 'stock', defaultBusinessUnitId: unitA.id,
        salePriceMajor: 1000, purchaseCostMajor: 600, lowStockThreshold: 2, trackLots: true, trackSerials: false,
        trackShelfExpiry: false, warrantyCapPolicy: 'capped_by_supplier', supplierWarrantyBufferDays: 0,
      }),
      createProduct(appDb, {
        organizationId: org.id, name: 'Li-Ion Battery', productType: 'stock', defaultBusinessUnitId: unitB.id,
        salePriceMajor: 500, purchaseCostMajor: 250, lowStockThreshold: 2, trackLots: true, trackSerials: false,
        trackShelfExpiry: false, warrantyCapPolicy: 'capped_by_supplier', supplierWarrantyBufferDays: 0,
      }),
    ]);
    expect((await sendJson(app, 'POST', '/api/purchases/bills', {
      supplierId: supplier.id, billDate: today,
      lines: [
        { productId: pA.id, qty: 20, unitCostMajor: 600, taxRatePct: 0 },
        { productId: pB.id, qty: 20, unitCostMajor: 250, taxRatePct: 0 },
      ],
    })).status).toBe(201);

    /* Guard: credit sale requires explicit non-walk-in active customer */
    const noCust = await sendJson(app, 'POST', '/api/pos/checkout', {
      saleDate: today, saleType: 'credit', paymentMode: 'cash', clientOfflineId: `cr-nocust-${sfx}`,
      lines: [{ productId: pA.id, qty: 1, taxRatePct: 0 }],
    });
    expect(noCust.status).toBe(400);
    expect(((await noCust.json()) as { code: string }).code).toBe('CREDIT_REQUIRES_CUSTOMER');

    const walkInCredit = await sendJson(app, 'POST', '/api/pos/checkout', {
      customerId: walkInCust.id, saleDate: today, saleType: 'credit', paymentMode: 'cash', clientOfflineId: `cr-walkin-${sfx}`,
      lines: [{ productId: pA.id, qty: 1, taxRatePct: 0 }],
    });
    expect(walkInCredit.status).toBe(400);
    expect(((await walkInCredit.json()) as { code: string }).code).toBe('CREDIT_REQUIRES_CUSTOMER');

    const inact = await sendJson(app, 'POST', '/api/pos/checkout', {
      customerId: inactiveCust.id, saleDate: today, saleType: 'credit', paymentMode: 'cash', clientOfflineId: `cr-inact-${sfx}`,
      lines: [{ productId: pA.id, qty: 1, taxRatePct: 0 }],
    });
    expect(inact.status).toBe(400);
    expect(((await inact.json()) as { code: string }).code).toBe('INACTIVE_CUSTOMER');

    /* Guard: over-tender on credit sale rolls back completely */
    const overTender = await sendJson(app, 'POST', '/api/pos/checkout', {
      customerId: regular.id, saleDate: today, saleType: 'credit', paymentMode: 'cash', tenderedMajor: '2000',
      clientOfflineId: `cr-over-${sfx}`, lines: [{ productId: pA.id, qty: 1, taxRatePct: 0 }],
    });
    expect(overTender.status).toBe(400);
    expect(((await overTender.json()) as { code: string }).code).toBe('TENDER_EXCEEDS_TOTAL');

    const invAfterRollbacks = await withTenantTx(appDb, org.id, (tx) => tx.select().from(salesInvoices));
    expect(invAfterRollbacks).toHaveLength(0);

    /* 1. Full credit POS sale (no bank needed, no SR created) + idempotent replay */
    const fullPayload = {
      customerId: regular.id, saleDate: today, saleType: 'credit', paymentMode: 'cash',
      clientOfflineId: `cr-full-${sfx}`, lines: [{ productId: pA.id, qty: 1, taxRatePct: 0 }],
    };
    const fullRes = await sendJson(app, 'POST', '/api/pos/checkout', fullPayload);
    expect(fullRes.status).toBe(201);
    const fullBody = (await fullRes.json()) as {
      replayed: boolean;
      receipt: { invoiceId: string; invoiceNumber: string; receiptVoucherNo: string | null; saleType: string; total: number; paid: number; balanceDue: number; change: number };
    };
    expect(fullBody.replayed).toBe(false);
    expect(fullBody.receipt.saleType).toBe('credit');
    expect(fullBody.receipt.receiptVoucherNo).toBeNull();
    expect(fullBody.receipt.paid).toBe(0);
    expect(fullBody.receipt.balanceDue).toBe(1000);
    expect(fullBody.receipt.change).toBe(0);

    const fullReplay = await sendJson(app, 'POST', '/api/pos/checkout', fullPayload);
    expect(fullReplay.status).toBe(201);
    expect(((await fullReplay.json()) as { replayed: boolean }).replayed).toBe(true);

    const [fullInv] = await withTenantTx(appDb, org.id, (tx) => tx.select().from(salesInvoices).where(eq(salesInvoices.id, fullBody.receipt.invoiceId)));
    expect(fullInv?.status).toBe('approved');
    expect(fullInv?.balanceDueMinor).toBe(100_000n);
    expect(await withTenantTx(appDb, org.id, (tx) => tx.select().from(salesReceipts))).toHaveLength(0);

    /* 2. Partial payment + credit across 2 divisions (current balance 1000 + 900 unpaid = 1900 <= 2000 limit) */
    const partRes = await sendJson(app, 'POST', '/api/pos/checkout', {
      customerId: regular.id, saleDate: today, saleType: 'credit', paymentMode: 'cash',
      bankAccountCode: NOMINAL_CODES.CASH_ON_HAND, tenderedMajor: '600',
      clientOfflineId: `cr-part-${sfx}`,
      lines: [{ productId: pA.id, qty: 1, taxRatePct: 0 }, { productId: pB.id, qty: 1, taxRatePct: 0 }],
    });
    expect(partRes.status).toBe(201);
    const partBody = (await partRes.json()) as {
      receipt: { invoiceId: string; receiptVoucherNo: string | null; saleType: string; total: number; paid: number; balanceDue: number };
    };
    expect(partBody.receipt.saleType).toBe('credit');
    expect(partBody.receipt.receiptVoucherNo).toMatch(/^SR-/);
    expect(partBody.receipt.paid).toBe(600);
    expect(partBody.receipt.balanceDue).toBe(900);

    const partSlices = await withTenantTx(appDb, org.id, (tx) =>
      tx.select().from(invoiceUnitSlices).where(eq(invoiceUnitSlices.documentId, partBody.receipt.invoiceId))
    );
    expect(partSlices.reduce((s, r) => s + r.paidAmountMinor, 0n)).toBe(60_000n);
    expect(partSlices.reduce((s, r) => s + r.remainingAmountMinor, 0n)).toBe(90_000n);

    /* 3. Credit limit exceeded (1900 + 500 = 2400 > 2000) blocked without override */
    const overLimit = await sendJson(app, 'POST', '/api/pos/checkout', {
      customerId: regular.id, saleDate: today, saleType: 'credit', paymentMode: 'cash',
      clientOfflineId: `cr-lim-${sfx}`, lines: [{ productId: pB.id, qty: 1, taxRatePct: 0 }],
    });
    expect(overLimit.status).toBe(400);
    expect(((await overLimit.json()) as { code: string }).code).toBe('CREDIT_LIMIT_EXCEEDED');

    /* 4. RBAC: clerk cannot override credit limit; restricted manager cannot; owner can */
    actorRole = 'clerk';
    isOrgAdmin = false;
    permissions = { pos_counter: ['view', 'add'] };
    const clerkOverride = await sendJson(app, 'POST', '/api/pos/checkout', {
      customerId: regular.id, saleDate: today, saleType: 'credit', overrideCreditLimit: true, paymentMode: 'cash',
      clientOfflineId: `cr-clk-${sfx}`, lines: [{ productId: pB.id, qty: 1, taxRatePct: 0 }],
    });
    expect(clerkOverride.status).toBe(403);

    actorRole = 'manager';
    permissions = { pos_counter: ['view', 'add'], credit_limit_override: ['approve'] };
    await adminDb.update(orgMemberPolicies).set({ isOrgAdmin: false, restrictAboveCreditLimit: true }).where(eq(orgMemberPolicies.userId, ownerId));
    const policyBlocked = await sendJson(app, 'POST', '/api/pos/checkout', {
      customerId: regular.id, saleDate: today, saleType: 'credit', overrideCreditLimit: true, paymentMode: 'cash',
      clientOfflineId: `cr-pol-${sfx}`, lines: [{ productId: pB.id, qty: 1, taxRatePct: 0 }],
    });
    expect(policyBlocked.status).toBe(403);

    await adminDb.update(orgMemberPolicies).set({ isOrgAdmin: true, restrictAboveCreditLimit: false }).where(eq(orgMemberPolicies.userId, ownerId));
    actorRole = 'owner';
    isOrgAdmin = true;
    permissions = undefined;
    const ownerOverride = await sendJson(app, 'POST', '/api/pos/checkout', {
      customerId: regular.id, saleDate: today, saleType: 'credit', overrideCreditLimit: true, paymentMode: 'cash',
      clientOfflineId: `cr-own-${sfx}`, lines: [{ productId: pB.id, qty: 1, taxRatePct: 0 }],
    });
    expect(ownerOverride.status).toBe(201);

    /* 5. Customer now over limit (2400 > 2000) can still pay cash in full */
    const cashOverLimit = await sendJson(app, 'POST', '/api/pos/checkout', {
      customerId: regular.id, saleDate: today, paymentMode: 'cash', bankAccountCode: NOMINAL_CODES.CASH_ON_HAND,
      tenderedMajor: '500', clientOfflineId: `cr-cash-${sfx}`, lines: [{ productId: pB.id, qty: 1, taxRatePct: 0 }],
    });
    expect(cashOverLimit.status).toBe(201);

    const stmts = await getAccountingStatements(appDb, org.id, 'accrual');
    expect(stmts.trialBalance.isBalanced).toBe(true);
  });
});
