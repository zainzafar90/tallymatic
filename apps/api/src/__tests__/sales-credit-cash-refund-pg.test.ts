import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb, journalEntries, receiptUnitAllocations, salesInvoices, withTenantTx } from '@tezaccount/db';
import { createApp } from '../app.js';
import { todayIsoDate, type ActorRole } from '../infra/tenant-context.js';
import { getAccountingStatements } from '../modules/ledger/accounting.query.js';
import { queryPartyBalancesAsOfTx } from '../modules/ledger/party-ledger.query.js';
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

describe.skipIf(!process.env.RUN_PG_TESTS)('Sales Credit Cash Refund, Zero Credit Policy & Payment Date', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('handles SC cash refund vs Khata, walk-in enforcement, cash-basis balance, zero-credit policy, payment date guards, and multi-customer quotes', async () => {
    const sfx = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const { org } = await bootstrapTenantOrg(adminDb, { name: `RetPol ${sfx}`, slug: `retpol-${sfx}` });
    const ownerId = await ensureOrgOwnerUser(adminDb, org.id, `retpol-${sfx}@tezaccount.pk`);
    let actorRole: ActorRole = 'owner';
    let isOrgAdmin = true;
    let permissions: Record<string, string[]> | undefined;
    const app = createApp({
      db: appDb, adminDb,
      resolveSession: async () => ({
        organizationId: org.id, actorId: ownerId, actorRole,
        canOverrideWarranty: actorRole === 'owner' || actorRole === 'manager', isOrgAdmin, permissions,
      }),
    });

    const [{ businessUnit: unitA }, { supplier }] = await Promise.all([
      createBusinessUnit(appDb, { organizationId: org.id, code: 'RET', name: 'Panels', colorHex: '#0F766E', priorityRank: 1, isDefault: true }),
      createSupplier(appDb, { organizationId: org.id, businessName: 'Ret Sup', termDays: 30, defaultSupplierWarrantyDays: 90, isTaxFiler: true }),
    ]);
    const [{ customer: named }, { customer: otherCust }, { customer: walkIn }] = await Promise.all([
      createCustomer(appDb, { organizationId: org.id, businessName: 'Ahsan Mobiles', termDays: 15, creditLimitMajor: '0', defaultDiscountPct: 0, isTaxFiler: false }),
      createCustomer(appDb, { organizationId: org.id, businessName: 'Nabeel Traders', termDays: 15, creditLimitMajor: '0', defaultDiscountPct: 0, isTaxFiler: false }),
      createCustomer(appDb, { organizationId: org.id, businessName: 'PARTS (Counter Sale/Cash Sale)', termDays: 0, defaultDiscountPct: 0, isTaxFiler: false }),
    ]);
    const { product } = await createProduct(appDb, {
      organizationId: org.id, name: 'LCD Display', productType: 'stock', defaultBusinessUnitId: unitA.id,
      salePriceMajor: 1000, purchaseCostMajor: 600, lowStockThreshold: 2, trackLots: true, trackSerials: false,
      trackShelfExpiry: false, warrantyCapPolicy: 'capped_by_supplier', supplierWarrantyBufferDays: 0,
    });
    expect((await sendJson(app, 'POST', '/api/purchases/bills', {
      supplierId: supplier.id, billDate: '2026-01-01', lines: [{ productId: product.id, qty: 20, unitCostMajor: 600, taxRatePct: 0 }],
    })).status).toBe(201);

    /* 1) Named customer has an open credit invoice (1000) AND a cash invoice with 10% tax (2200) */
    const creditInvRes = await sendJson(app, 'POST', '/api/sales/invoices', {
      customerId: named.id, invoiceDate: '2026-01-10', lines: [{ productId: product.id, qty: 1, unitPriceMajor: 1000, taxRatePct: 0 }],
    });
    expect(creditInvRes.status).toBe(201);
    const creditInvId = ((await creditInvRes.json()) as { invoiceId: string }).invoiceId;

    const cashInvRes = await sendJson(app, 'POST', '/api/sales/invoices', {
      customerId: named.id, invoiceDate: '2026-01-10',
      lines: [{ productId: product.id, qty: 2, unitPriceMajor: 1000, taxRatePct: 10 }],
      inlineReceipt: { amountMajor: '2200', paymentMode: 'cash' },
    });
    expect(cashInvRes.status).toBe(201);
    const cashInvId = ((await cashInvRes.json()) as { invoiceId: string }).invoiceId;

    /* Guard: unpaid credit invoice rejects cash_refund */
    const badCashRet = await sendJson(app, 'POST', '/api/sales/credits', {
      invoiceId: creditInvId, creditDate: '2026-01-11', restockType: 'good_stock', refundMode: 'cash_refund',
      lines: [{ productId: product.id, qty: 1 }],
    });
    expect(badCashRet.status).toBe(400);
    expect(((await badCashRet.json()) as { code: string }).code).toBe('CASH_REFUND_REQUIRES_PAID_SURPLUS');

    /* Return 1 qty of cash invoice as CASH REFUND despite open Khata balance on creditInv */
    const scCashRes = await sendJson(app, 'POST', '/api/sales/credits', {
      invoiceId: cashInvId, creditDate: '2026-01-11', restockType: 'good_stock', refundMode: 'cash_refund',
      lines: [{ productId: product.id, qty: 1 }],
    });
    expect(scCashRes.status).toBe(201);
    const scCashBody = (await scCashRes.json()) as { credit: { id: string; refundMode: string; cashRefunded: number; refundVoucherNo: string | null } };
    expect(scCashBody.credit.refundMode).toBe('cash_refund');
    expect(scCashBody.credit.cashRefunded).toBe(1100);
    expect(scCashBody.credit.refundVoucherNo).toBeTruthy();

    /* Double-offset on cash-refunded SC must fail (0 remaining unapplied credit) */
    const dupOffset = await sendJson(app, 'POST', `/api/sales/credits/${scCashBody.credit.id}/offset`, {
      offsetDate: '2026-01-12', targetInvoiceId: creditInvId,
    });
    expect(dupOffset.status).toBe(400);

    /* Verify RSR journal & RSR_SC allocation + customer balance still equals 1000 (creditInv untouched) */
    const checkState = await withTenantTx(appDb, org.id, async (tx) => {
      const [scRow] = await tx.select().from(salesInvoices).where(eq(salesInvoices.id, scCashBody.credit.id));
      const [rsrRow] = await tx.select().from(journalEntries).where(eq(journalEntries.sourceEntityId, scCashBody.credit.id));
      const allocs = await tx.select().from(receiptUnitAllocations).where(eq(receiptUnitAllocations.documentId, scCashBody.credit.id));
      const balMap = await queryPartyBalancesAsOfTx(tx, org.id, 'customer');

      return { scRow, rsrRow, allocs, bal: balMap.get(named.id) ?? 0n };
    });
    expect(checkState.scRow?.creditedMinor).toBe(110000n);
    expect(checkState.allocs.some((a) => a.settlementType === 'RSR_SC' && a.allocatedAmountMinor === 110000n)).toBe(true);
    expect(checkState.bal).toBe(100000n);

    /* Return 2nd qty of cash invoice as ADJUST IN KHATA -> customer balance drops from 1000 to -100 */
    const scKhataRes = await sendJson(app, 'POST', '/api/sales/credits', {
      invoiceId: cashInvId, creditDate: '2026-01-12', restockType: 'good_stock', refundMode: 'credit_khata',
      lines: [{ productId: product.id, qty: 1 }],
    });
    expect(scKhataRes.status).toBe(201);
    const scKhataBody = (await scKhataRes.json()) as { credit: { refundMode: string; cashRefunded: number; refundVoucherNo: string | null } };
    expect(scKhataBody.credit.refundMode).toBe('credit_khata');
    expect(scKhataBody.credit.cashRefunded).toBe(0);
    expect(scKhataBody.credit.refundVoucherNo).toBeNull();

    /* Both accrual AND cash-basis Trial Balances must stay 100% balanced */
    const [accrualStmt, cashStmt] = await Promise.all([
      getAccountingStatements(appDb, org.id, 'accrual'),
      getAccountingStatements(appDb, org.id, 'cash'),
    ]);
    expect(accrualStmt.trialBalance.isBalanced).toBe(true);
    expect(cashStmt.trialBalance.isBalanced).toBe(true);

    /* 2) Walk-in return: explicit credit_khata rejected; omitted mode auto-refunds cash & enforces RBAC */
    const walkInvRes = await sendJson(app, 'POST', '/api/sales/invoices', {
      customerId: walkIn.id, invoiceDate: '2026-01-12',
      lines: [{ productId: product.id, qty: 1, unitPriceMajor: 1000, taxRatePct: 0 }],
      inlineReceipt: { amountMajor: '1000', paymentMode: 'cash' },
    });
    const walkInvId = ((await walkInvRes.json()) as { invoiceId: string }).invoiceId;
    const walkKhata = await sendJson(app, 'POST', '/api/sales/credits', {
      invoiceId: walkInvId, creditDate: '2026-01-12', restockType: 'good_stock', refundMode: 'credit_khata',
      lines: [{ productId: product.id, qty: 1 }],
    });
    expect(walkKhata.status).toBe(400);
    expect(((await walkKhata.json()) as { code: string }).code).toBe('WALKIN_REQUIRES_CASH_REFUND');

    actorRole = 'clerk';
    isOrgAdmin = false;
    permissions = { sales_credits: ['add'] };
    const noRefundPerm = await sendJson(app, 'POST', '/api/sales/credits', {
      invoiceId: walkInvId, creditDate: '2026-01-12', restockType: 'good_stock',
      lines: [{ productId: product.id, qty: 1 }],
    });
    expect(noRefundPerm.status).toBe(403);

    permissions = { sales_credits: ['add'], customer_refunds: ['add'] };
    const walkAutoCash = await sendJson(app, 'POST', '/api/sales/credits', {
      invoiceId: walkInvId, creditDate: '2026-01-12', restockType: 'good_stock',
      lines: [{ productId: product.id, qty: 1 }],
    });
    expect(walkAutoCash.status).toBe(201);
    expect(((await walkAutoCash.json()) as { credit: { refundMode: string } }).credit.refundMode).toBe('cash_refund');

    /* 3) Zero Credit Limit Admin Policy: manager blocked from changing policy, allowed on other prefs; owner toggles */
    actorRole = 'manager';
    isOrgAdmin = false;
    permissions = undefined;
    expect((await sendJson(app, 'PUT', '/api/settings/smart', { preferences: { zeroCreditLimitPolicy: 'block_credit' } })).status).toBe(403);
    expect((await sendJson(app, 'PUT', '/api/settings/smart', { preferences: { roundOffSales: true } })).status).toBe(200);

    actorRole = 'owner';
    isOrgAdmin = true;
    expect((await sendJson(app, 'PUT', '/api/settings/smart', { preferences: { zeroCreditLimitPolicy: 'block_credit' } })).status).toBe(200);

    const blockedInv = await sendJson(app, 'POST', '/api/sales/invoices', {
      customerId: otherCust.id, invoiceDate: today, lines: [{ productId: product.id, qty: 1, unitPriceMajor: 1000, taxRatePct: 0 }],
    });
    expect(blockedInv.status).toBe(400);
    expect(((await blockedInv.json()) as { code: string }).code).toBe('CREDIT_LIMIT_NOT_SET');

    /* Paid-in-full cash sale still allowed under block_credit; override also works */
    expect((await sendJson(app, 'POST', '/api/sales/invoices', {
      customerId: otherCust.id, invoiceDate: today, lines: [{ productId: product.id, qty: 1, unitPriceMajor: 1000, taxRatePct: 0 }],
      inlineReceipt: { amountMajor: '1000', paymentMode: 'cash' },
    })).status).toBe(201);

    /* Customer with advance credit (-100 on named) can buy <= 100 on credit even under block_credit */
    expect((await sendJson(app, 'POST', '/api/sales/invoices', {
      customerId: named.id, invoiceDate: '2026-01-13', lines: [{ productId: product.id, qty: 1, unitPriceMajor: 100, taxRatePct: 0 }],
    })).status).toBe(201);

    /* 4) Payment date guard: rejecting payment dated before invoice date */
    const earlyPay = await sendJson(app, 'POST', '/api/sales/tranches', {
      customerId: named.id, invoiceId: creditInvId, paymentDate: '2026-01-05', amountMajor: '500', paymentMode: 'cash',
    });
    expect(earlyPay.status).toBe(400);
    expect(((await earlyPay.json()) as { code: string }).code).toBe('PAYMENT_DATE_BEFORE_INVOICE');

    /* 5) Quotations multi-select customerIds filter */
    expect((await sendJson(app, 'POST', '/api/sales/pipeline', {
      docType: 'SQ', customerId: named.id, docDate: today, lines: [{ productId: product.id, qty: 1, unitPriceMajor: 1000 }],
    })).status).toBe(201);
    expect((await sendJson(app, 'POST', '/api/sales/pipeline', {
      docType: 'SQ', customerId: otherCust.id, docDate: today, lines: [{ productId: product.id, qty: 1, unitPriceMajor: 1000 }],
    })).status).toBe(201);
    const quotesRes = await app.request(`/api/sales/quotes?customerIds=${named.id},${otherCust.id}`);
    expect(quotesRes.status).toBe(200);
    expect(((await quotesRes.json()) as { totalQuotations: number }).totalQuotations).toBe(2);
  });
});
