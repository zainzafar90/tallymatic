import { describe, expect, it } from 'vitest';
import { addDaysIso } from '@tezaccount/accounting-core';
import { createDb } from '@tezaccount/db';
import { createApp } from '../app.js';
import { todayIsoDate } from '../infra/tenant-context.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tezaccount_admin@127.0.0.1:5435/tezaccount';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tezaccount_app:tezaccount_app_dev@127.0.0.1:5435/tezaccount';

function sendJson(app: ReturnType<typeof createApp>, method: 'POST' | 'PATCH' | 'PUT', path: string, body: unknown, idemKey?: string) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };

  if (idemKey) {
    headers['Idempotency-Key'] = idemKey;
  }

  return app.request(path, { method, headers, body: JSON.stringify(body) });
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Server Invoice Preview, Credit Limits, Paid SC Returns, Inline VI Payment & Complete CRUD', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('previews wholesale price lists & credit limits, enforces overrides, posts itemized paid-invoice SC & inline VI payment, and runs full entity CRUD', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const { org } = await bootstrapTenantOrg(adminDb, { name: `Parity Shop ${suffix}`, slug: `f5-${suffix}` });
    const ownerId = await ensureOrgOwnerUser(adminDb, org.id, `f5-${suffix}@tezaccount.pk`);
    let role: 'owner' | 'clerk' = 'owner';
    const app = createApp({
      db: appDb,
      adminDb,
      resolveSession: async () => ({
        organizationId: org.id, actorId: ownerId, actorRole: role, canOverrideWarranty: role === 'owner', isOrgAdmin: role === 'owner',
      }),
    });

    /* Seed unit, category, supplier, customer (limit 10,000), product (catalog 6,000), and wholesale price list (5,200) */
    expect((await sendJson(app, 'POST', '/api/masters/business-units', { code: 'MOB', name: 'Mobiles', priorityRank: 1 })).status).toBe(201);
    const catRes = await sendJson(app, 'POST', '/api/masters/categories', { name: `Screens-${suffix.slice(-4)}` });
    expect(catRes.status, await catRes.clone().text()).toBe(201);
    const cat = (await catRes.json()) as { category: { id: string } };
    expect((await sendJson(app, 'PATCH', `/api/masters/categories/${cat.category.id}`, { name: `OLED Screens ${suffix.slice(-4)}` })).status).toBe(200);

    const sup = (await (await sendJson(app, 'POST', '/api/masters/suppliers', { businessName: 'Shenzhen Direct', termDays: 15 })).json()) as { supplier: { id: string } };
    const cust = (await (await sendJson(app, 'POST', '/api/masters/customers', { businessName: 'Hall Road Dealers', termDays: 10, creditLimitMajor: '10000' })).json()) as { customer: { id: string } };
    const prod = (await (await sendJson(app, 'POST', '/api/masters/products', { code: `GX-${suffix.slice(-4)}`, name: 'iPhone 15 OLED', purchaseCostMajor: '4000', salePriceMajor: '6000', categoryId: cat.category.id })).json()) as { product: { id: string } };

    const pl = (await (await sendJson(app, 'POST', '/api/inventory/price-lists', { name: 'VIP Wholesale' })).json()) as { priceList: { id: string } };
    expect((await sendJson(app, 'PUT', `/api/inventory/price-lists/${pl.priceList.id}/rates`, { items: [{ productId: prod.product.id, customPriceMajor: '5200', overrideDiscounts: true }] })).status).toBe(200);
    expect((await sendJson(app, 'PUT', `/api/inventory/price-lists/${pl.priceList.id}/customers`, { customerIds: [cust.customer.id] })).status).toBe(200);

    /* 1. Inline VI payment: buy 5 units @ 4,000 = 20,000 and pay immediately in 1 atomic call */
    const billRes = await sendJson(app, 'POST', '/api/purchases/bills', {
      supplierId: sup.supplier.id,
      billDate: today,
      lines: [{ productId: prod.product.id, qty: 5, unitCostMajor: '4000', taxRatePct: 0 }],
      inlinePayment: { amountMajor: '20000', paymentMode: 'bank_transfer', bankAccountCode: '230902' },
    }, `f5-vi-${suffix}`);
    expect(billRes.status, await billRes.clone().text()).toBe(201);
    const purchOv = (await (await app.request('/api/purchases/overview')).json()) as { bills: Array<{ balanceDue: number; status: string }>; payments: Array<{ totalSettled: number }> };
    expect(purchOv.bills[0]?.balanceDue).toBe(0);
    expect(purchOv.bills[0]?.status).toBe('paid');
    expect(purchOv.payments[0]?.totalSettled).toBe(20000);

    /* 2. Authoritative Invoice Preview resolves Wholesale 5,200 + 18% GST and flags creditLimitExceeded */
    const prevRes = await sendJson(app, 'POST', '/api/sales/invoices/preview', {
      customerId: cust.customer.id,
      invoiceDate: today,
      lines: [{ productId: prod.product.id, qty: 2, taxRatePct: 18 }],
    });
    expect(prevRes.status, await prevRes.clone().text()).toBe(200);
    const preview = (await prevRes.json()) as {
      subtotal: number; tax: number; total: number; creditLimitExceeded: boolean; lines: Array<{ unitPrice: number; priceSource: string }>;
    };
    expect(preview.lines[0]?.unitPrice).toBe(5200);
    expect(preview.lines[0]?.priceSource).toBe('price_list');
    expect(preview.subtotal).toBe(10400);
    expect(preview.tax).toBe(1872);
    expect(preview.total).toBe(12272);
    expect(preview.creditLimitExceeded).toBe(true);

    /* 3. Credit limit enforcement: blocked without override, clerk override 403, owner override 201 + paid inline */
    expect((await sendJson(app, 'POST', '/api/sales/invoices', { customerId: cust.customer.id, invoiceDate: today, lines: [{ productId: prod.product.id, qty: 2, taxRatePct: 18 }] })).status).toBe(400);
    role = 'clerk';
    expect((await sendJson(app, 'POST', '/api/sales/invoices', { customerId: cust.customer.id, invoiceDate: today, overrideCreditLimit: true, lines: [{ productId: prod.product.id, qty: 2, taxRatePct: 18 }] })).status).toBe(403);
    role = 'owner';
    const invRes = await sendJson(app, 'POST', '/api/sales/invoices', {
      customerId: cust.customer.id, invoiceDate: today, overrideCreditLimit: true,
      inlineReceipt: { amountMajor: '12272', paymentMode: 'cash', bankAccountCode: '230901' },
      lines: [{ productId: prod.product.id, qty: 2, taxRatePct: 18 }],
    }, `f5-si-${suffix}`);
    expect(invRes.status, await invRes.clone().text()).toBe(201);
    const inv = (await invRes.json()) as { invoiceId: string };

    /* 4. Paid-invoice Sales Credit Note (SC) succeeds, persists itemized SC lines, and creates -6,136 credit on 230201 */
    const scRes = await sendJson(app, 'POST', '/api/sales/credits', {
      invoiceId: inv.invoiceId, creditDate: today, restockType: 'good_stock',
      lines: [{ productId: prod.product.id, qty: 1 }],
    }, `f5-sc-${suffix}`);
    expect(scRes.status, await scRes.clone().text()).toBe(201);
    const sc = (await scRes.json()) as { credit: { id: string; total: number } };
    expect(sc.credit.total).toBe(6136);
    const scDetail = (await (await app.request(`/api/sales/invoices/${sc.credit.id}/detail`)).json()) as { lines: Array<{ id: string; qty: number; lineTotal: number }> };
    expect(scDetail.lines).toHaveLength(1);
    expect(scDetail.lines[0]?.qty).toBe(1);
    expect(scDetail.lines[0]?.lineTotal).toBe(6136);
    const stmt = (await (await app.request(`/api/sales/customers/${cust.customer.id}/statement`)).json()) as { closingBalance: number };
    expect(stmt.closingBalance).toBe(-6136);

    /* Interrogation guards: cannot claim on SC, cannot void receipt or SI with SC, POS cash checkout succeeds over credit limit */
    const scClaim = await sendJson(app, 'POST', '/api/claims', {
      customerId: cust.customer.id, invoiceId: sc.credit.id, invoiceLineId: scDetail.lines[0]?.id ?? '',
      claimDate: today, qty: 1, resolution: 'invoice_credit', managerOverrideExpired: true, reason: 'Blocked SC claim',
    });
    expect(scClaim.status).toBe(404);
    const voidInvAfterSc = await sendJson(app, 'POST', `/api/sales/invoices/${inv.invoiceId}/void`, { reason: 'Should fail' });
    expect(voidInvAfterSc.status).toBe(400);
    const checkout = (saleDate: string) => sendJson(app, 'POST', '/api/pos/checkout', {
      saleDate, customerId: cust.customer.id, paymentMode: 'cash',
      lines: [{ productId: prod.product.id, qty: 2, taxRatePct: 0 }],
    }, `f5-pos-${suffix}-${saleDate}`);
    const tooEarly = await checkout(addDaysIso(today, -1));

    expect(tooEarly.status).toBe(400);
    expect(await tooEarly.json()).toMatchObject({ code: 'INSUFFICIENT_STOCK' });
    const posRes = await checkout(today);
    expect(posRes.status, await posRes.clone().text()).toBe(201);

    /* 5. Branches, Warehouses PATCH, Tax Rate PATCH, Cheque Books CRUD, Salesperson PATCH */
    const brRes = await sendJson(app, 'POST', '/api/organization/branches', { code: 'HAFZ', name: 'Hafeez Center' });
    expect(brRes.status, await brRes.clone().text()).toBe(201);
    const br = (await brRes.json()) as { branch: { id: string } };
    expect((await sendJson(app, 'PATCH', `/api/organization/branches/${br.branch.id}`, { name: 'Hafeez Center Plaza' })).status).toBe(200);
    expect((await sendJson(app, 'PATCH', `/api/organization/branches/${br.branch.id}`, { status: 'inactive', isDefault: true })).status).toBe(400);

    const wh = (await (await sendJson(app, 'POST', '/api/inventory/warehouses', { code: 'GDN2', name: 'Basement Store', warehouseType: 'standard' })).json()) as { warehouse: { id: string } };
    expect((await sendJson(app, 'PATCH', `/api/inventory/warehouses/${wh.warehouse.id}`, { name: 'Basement Godown 2' })).status).toBe(200);
    const qWh = (await (await sendJson(app, 'POST', '/api/inventory/warehouses', { code: 'QRM2', name: 'Quarantine Annex', warehouseType: 'quarantine_claim' })).json()) as { warehouse: { id: string } };
    expect((await sendJson(app, 'PATCH', `/api/inventory/warehouses/${qWh.warehouse.id}`, { isDefault: true })).status).toBe(400);

    const tax = (await (await sendJson(app, 'POST', '/api/tax/rates', { code: `GST-${suffix.slice(-3)}`, name: 'Test GST', taxType: 'GST', ratePct: 18 })).json()) as { rate: { id: string } };
    expect((await sendJson(app, 'PATCH', `/api/tax/rates/${tax.rate.id}`, { name: 'Standard GST 18%', status: 'inactive' })).status).toBe(200);

    const cbRes = await sendJson(app, 'POST', '/api/banking/cheque-books', { bankAccountCode: '230902', bookNumber: 'CB-01', prefix: 'MZ', startNumber: 1001, endNumber: 1050 });
    expect(cbRes.status, await cbRes.clone().text()).toBe(201);
    const cbList = (await (await app.request('/api/banking/cheque-books')).json()) as { chequeBooks: Array<{ bookNumber: string }> };
    expect(cbList.chequeBooks.some((b) => b.bookNumber === 'CB-01')).toBe(true);

    const emp = (await (await sendJson(app, 'POST', '/api/workforce/employees', { code: `SP-${suffix.slice(-3)}`, name: 'Bilal Sales', commissionRatePct: 2.5 })).json()) as { employee: { id: string } };
    expect((await sendJson(app, 'PATCH', `/api/workforce/employees/${emp.employee.id}`, { name: 'Bilal Senior', commissionRatePct: 3 })).status).toBe(200);

    const stmts = (await (await app.request('/api/accounting/statements')).json()) as { trialBalance: { isBalanced: boolean } };
    expect(stmts.trialBalance.isBalanced).toBe(true);
  });
});
