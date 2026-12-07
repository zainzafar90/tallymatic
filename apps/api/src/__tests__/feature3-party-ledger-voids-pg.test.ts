import { describe, expect, it } from 'vitest';
import { branches, createDb, withTenantTx } from '@tallymatic/db';
import { createApp } from '../app.js';
import { todayIsoDate } from '../infra/tenant-context.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tallymatic_admin@127.0.0.1:5435/tallymatic';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tallymatic_app:tallymatic_app_dev@127.0.0.1:5435/tallymatic';

function sendJson(app: ReturnType<typeof createApp>, method: 'POST' | 'PATCH', path: string, body: unknown, idemKey?: string) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };

  if (idemKey) {
    headers['Idempotency-Key'] = idemKey;
  }

  return app.request(path, { method, headers, body: JSON.stringify(body) });
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Feature #3 — Ledger-True Party Engine (230201/120101), Voids & RSR, Branch-Prefixed Sequences', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('posts advances to 230201, unifies party balances & statements from GL, executes SI/SR/VI/VP voids & RSR, and numbers per branch+FY', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const { org } = await bootstrapTenantOrg(adminDb, { name: `Ledger True ${suffix}`, slug: `f3-${suffix}` });
    const ownerId = await ensureOrgOwnerUser(adminDb, org.id, `f3-${suffix}@tallymatic.pk`);
    let role: 'owner' | 'clerk' = 'owner';
    const app = createApp({
      db: appDb,
      adminDb,
      resolveSession: async () => ({
        organizationId: org.id, actorId: ownerId, actorRole: role, canOverrideWarranty: role === 'owner', isOrgAdmin: role === 'owner',
      }),
    });

    /* Seed branch 2, unit, supplier, customer, product */
    const [br2] = await withTenantTx(appDb, org.id, (tx) =>
      tx.insert(branches).values({ organizationId: org.id, code: 'LHR2', name: 'Hall Road 2', isDefault: false }).returning()
    );
    expect((await sendJson(app, 'POST', '/api/masters/business-units', { code: 'MOB', name: 'Mobiles', priorityRank: 1 })).status).toBe(201);
    const sup = (await (await sendJson(app, 'POST', '/api/masters/suppliers', { businessName: 'Global Parts', termDays: 15 })).json()) as { supplier: { id: string } };
    const cust = (await (await sendJson(app, 'POST', '/api/masters/customers', { businessName: 'Lahore GSM', termDays: 10 })).json()) as { customer: { id: string } };
    const prod = (await (await sendJson(app, 'POST', '/api/masters/products', { code: `LCD-${suffix.slice(-4)}`, name: 'OLED Screen', purchaseCostMajor: '4000', salePriceMajor: '6000' })).json()) as { product: { id: string } };

    /* 1. Invalid calendar date & dueDate < invoiceDate rejected with 400 */
    expect((await sendJson(app, 'POST', '/api/sales/invoices', { customerId: cust.customer.id, invoiceDate: '2026-02-30', lines: [{ productId: prod.product.id, qty: 1 }] })).status).toBe(400);
    expect((await sendJson(app, 'POST', '/api/sales/invoices', { customerId: cust.customer.id, invoiceDate: '2026-12-10', dueDate: '2026-12-01', lines: [{ productId: prod.product.id, qty: 1 }] })).status).toBe(400);

    /* 2. On-account advance SR with ZERO open invoices posts to 230201 Debtors (never 120501) */
    const advSrRes = await sendJson(app, 'POST', '/api/sales/tranches', {
      customerId: cust.customer.id, paymentDate: today, amountMajor: '10000', paymentMode: 'cash', bankAccountCode: '230901', allocationMode: 'pro_rata',
    }, `f3-adv-${suffix}`);
    expect(advSrRes.status, await advSrRes.clone().text()).toBe(201);
    const advSr = (await advSrRes.json()) as { receiptId: string; voucherNo: string };
    expect(advSr.voucherNo).toMatch(/^SR-MAIN-\d{4}-\d{4}$/);

    const stmts1 = (await (await app.request('/api/accounting/statements')).json()) as {
      trialBalance: { isBalanced: boolean; rows: Array<{ accountCode: string; netDebit: number; netCredit: number }> };
    };
    const row120501 = stmts1.trialBalance.rows.find((r) => r.accountCode === '120501');
    const row230201 = stmts1.trialBalance.rows.find((r) => r.accountCode === '230201');
    expect((row120501?.netCredit ?? 0) + (row120501?.netDebit ?? 0)).toBe(0);
    expect(row230201?.netCredit).toBe(10000);

    /* 3. Supplier advance VP with ZERO open bills works & reconciles */
    const advVpRes = await sendJson(app, 'POST', '/api/purchases/payments', {
      supplierId: sup.supplier.id, paymentDate: today, bankAccountCode: '230902', amountMajor: '5000',
    }, `f3-vp-adv-${suffix}`);
    expect(advVpRes.status, await advVpRes.clone().text()).toBe(201);
    const advVp = (await advVpRes.json()) as { payment: { id: string; voucherNo: string } };
    expect(advVp.payment.voucherNo).toMatch(/^VP-MAIN-\d{4}-\d{4}$/);

    /* 4. Receive VI stock, sell SI on Branch 2 -> verify branch-prefixed sequence & unified -4000 balance */
    const billRes = await sendJson(app, 'POST', '/api/purchases/bills', {
      supplierId: sup.supplier.id, billDate: today, lines: [{ productId: prod.product.id, qty: 5, unitCostMajor: '4000', taxRatePct: 0 }],
    }, `f3-vi-${suffix}`);
    expect(billRes.status, await billRes.clone().text()).toBe(201);
    const bill = (await billRes.json()) as { bill: { id: string; billNumber: string } };
    expect(bill.bill.billNumber).toMatch(/^VI-MAIN-\d{4}-\d{4}$/);

    const invRes = await sendJson(app, 'POST', '/api/sales/invoices', {
      customerId: cust.customer.id, branchId: br2?.id, invoiceDate: today, lines: [{ productId: prod.product.id, qty: 1, unitPriceMajor: '6000', taxRatePct: 0 }],
    }, `f3-si-${suffix}`);
    expect(invRes.status, await invRes.clone().text()).toBe(201);
    const inv = (await invRes.json()) as { invoiceId: string; invoiceNumber: string };
    expect(inv.invoiceNumber).toMatch(/^SI-LHR2-\d{4}-\d{4}$/);

    /* All 3 surfaces agree: Customer net balance = 6000 - 10000 = -4000 */
    const stmtJson = (await (await app.request(`/api/sales/customers/${cust.customer.id}/statement`)).json()) as { closingBalance: number; rows: Array<{ voucherNo: string }> };
    const regJson = (await (await app.request('/api/sales/invoices')).json()) as { customers: Array<{ id: string; openBalance: number }> };
    const khataJson = (await (await app.request('/api/khata/overview')).json()) as { customers: Array<{ id: string; openReceivable: number }> };
    expect(stmtJson.closingBalance).toBe(-4000);
    expect(regJson.customers.find((c) => c.id === cust.customer.id)?.openBalance).toBe(-4000);
    expect(khataJson.customers.find((c) => c.id === cust.customer.id)?.openReceivable).toBe(-4000);

    /* 5. RSR Refund of 3,000 cash from credit balance (-4000 -> -1000); over-refund 5,000 blocked */
    role = 'clerk';
    expect((await sendJson(app, 'POST', `/api/sales/receipts/${advSr.receiptId}/refund`, { refundDate: today, amountMajor: '1000', bankAccountCode: '230901', reason: 'Clerk blocked' })).status).toBe(403);
    expect((await sendJson(app, 'POST', `/api/sales/invoices/${inv.invoiceId}/void`, { voidDate: today, reason: 'Clerk blocked' })).status).toBe(403);

    role = 'owner';
    expect((await sendJson(app, 'POST', `/api/sales/receipts/${advSr.receiptId}/refund`, { refundDate: today, amountMajor: '5000', bankAccountCode: '230901', reason: 'Over refund' })).status).toBe(400);
    const rsrRes = await sendJson(app, 'POST', `/api/sales/receipts/${advSr.receiptId}/refund`, {
      refundDate: today, amountMajor: '3000', bankAccountCode: '230901', reason: 'Excess advance returned',
    }, `f3-rsr-${suffix}`);
    expect(rsrRes.status, await rsrRes.clone().text()).toBe(201);
    const stmtAfterRsr = (await (await app.request(`/api/sales/customers/${cust.customer.id}/statement`)).json()) as { closingBalance: number };
    expect(stmtAfterRsr.closingBalance).toBe(-1000);

    /* 5b. Interrogation regressions: voidDate < docDate, receipt void blocked after RSR, cross-tenant customer rejected */
    expect((await sendJson(app, 'POST', `/api/sales/invoices/${inv.invoiceId}/void`, { voidDate: '2020-01-01', reason: 'Backdated void' })).status).toBe(400);
    expect((await sendJson(app, 'POST', `/api/sales/receipts/${advSr.receiptId}/void`, { voidDate: today, reason: 'Already refunded' })).status).toBe(409);
    const { org: org2 } = await bootstrapTenantOrg(adminDb, { name: `Other Tenant ${suffix}`, slug: `f3-other-${suffix}` });
    const otherOwnerId = await ensureOrgOwnerUser(adminDb, org2.id, `f3-other-${suffix}@tallymatic.pk`);
    const otherApp = createApp({
      db: appDb,
      adminDb,
      resolveSession: async () => ({ organizationId: org2.id, actorId: otherOwnerId, actorRole: 'owner', canOverrideWarranty: true, isOrgAdmin: true }),
    });
    const otherCust = (await (await sendJson(otherApp, 'POST', '/api/masters/customers', { businessName: 'Foreign Shop', termDays: 7 })).json()) as { customer: { id: string } };
    expect((await sendJson(app, 'POST', '/api/sales/tranches', { customerId: otherCust.customer.id, paymentDate: today, amountMajor: '1000', paymentMode: 'cash', bankAccountCode: '230901', allocationMode: 'pro_rata' })).status).toBe(404);

    /* 6. Voiding VI while 1 unit is sold is blocked; void SI -> restores stock -> then void VI succeeds */
    expect((await sendJson(app, 'POST', `/api/purchases/bills/${bill.bill.id}/void`, { voidDate: today, reason: 'Stock consumed' })).status).toBe(400);
    const voidSiRes = await sendJson(app, 'POST', `/api/sales/invoices/${inv.invoiceId}/void`, { voidDate: today, reason: 'Wrong customer billed' }, `f3-vsi-${suffix}`);
    expect(voidSiRes.status, await voidSiRes.clone().text()).toBe(200);
    const voidViRes = await sendJson(app, 'POST', `/api/purchases/bills/${bill.bill.id}/void`, { voidDate: today, reason: 'Duplicate bill' }, `f3-vvi-${suffix}`);
    expect(voidViRes.status, await voidViRes.clone().text()).toBe(200);
    const voidVpRes = await sendJson(app, 'POST', `/api/purchases/payments/${advVp.payment.id}/void`, { voidDate: today, reason: 'Wrong bank' }, `f3-vvp-${suffix}`);
    expect(voidVpRes.status, await voidVpRes.clone().text()).toBe(200);

    /* Final Trial Balance strictly balanced on BOTH accrual and cash basis */
    const stmtsEnd = (await (await app.request('/api/accounting/statements')).json()) as { trialBalance: { isBalanced: boolean } };
    const stmtsCash = (await (await app.request('/api/accounting/statements?basis=cash')).json()) as { trialBalance: { isBalanced: boolean } };
    expect(stmtsEnd.trialBalance.isBalanced).toBe(true);
    expect(stmtsCash.trialBalance.isBalanced).toBe(true);
  });
});
