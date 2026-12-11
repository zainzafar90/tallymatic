import { and, eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb, salesInvoiceLines, salesInvoices, supplierBills, withTenantTx } from '@tezaccount/db';
import { createApp } from '../app.js';
import { createBusinessUnit } from '../modules/masters/business-unit-masters.service.js';
import { createCustomer } from '../modules/masters/customer-masters.service.js';
import { createProduct } from '../modules/masters/product-masters.service.js';
import { createSupplier } from '../modules/masters/supplier-masters.service.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://dgxspark@127.0.0.1:5432/tezaccount_pg_test';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tezaccount_app:tezaccount_app_dev@127.0.0.1:5432/tezaccount_pg_test';

function postJson(app: ReturnType<typeof createApp>, path: string, body: unknown, key?: string) {
  return app.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(key ? { 'Idempotency-Key': key } : {}) },
    body: JSON.stringify(body),
  });
}

async function runReport<T>(app: ReturnType<typeof createApp>, body: unknown): Promise<{ rows: T[] }> {
  const res = await postJson(app, '/api/reports/run', body);

  expect(res.status, await res.clone().text()).toBe(200);

  return ((await res.json()) as { report: { rows: T[] } }).report;
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Wave 2 bill-wise Octal opening balances', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('imports multi-bill AR/AP openings, labels statements cleanly, ages by dueDate, settles, and excludes from sales/tax reports', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const cutover = '2026-07-01';
    const tenant = await bootstrapTenantOrg(adminDb, { name: `Wave2 Shop ${suffix}`, slug: `w2-${suffix}` });
    const ownerId = await ensureOrgOwnerUser(adminDb, tenant.org.id, `w2-${suffix}@tezaccount.pk`);

    await adminDb.execute(sql`UPDATE organizations SET ntn = '1234567-8', stn = '1234567890123' WHERE id = ${tenant.org.id}`);
    await adminDb.execute(sql`
      INSERT INTO org_subscriptions (organization_id, plan_id, status, billing_cycle)
      SELECT ${tenant.org.id}, id, 'active', 'monthly' FROM plans WHERE code = 'enterprise_all_unlocked'
      ON CONFLICT (organization_id) DO UPDATE SET plan_id = EXCLUDED.plan_id
    `);

    const app = createApp({
      db: appDb,
      adminDb,
      resolveSession: async () => ({
        organizationId: tenant.org.id, actorId: ownerId, actorRole: 'owner', canOverrideWarranty: true, isOrgAdmin: true,
      }),
    });

    const [{ businessUnit }, { customer }, { supplier }] = await Promise.all([
      createBusinessUnit(appDb, { organizationId: tenant.org.id, code: 'MOB', name: 'Mobiles', colorHex: '#0F766E', priorityRank: 1, isDefault: true }),
      createCustomer(appDb, { organizationId: tenant.org.id, businessName: 'Noori Mobiles', termDays: 15, defaultDiscountPct: 0, isTaxFiler: true }),
      createSupplier(appDb, { organizationId: tenant.org.id, businessName: 'Hall Road Parts', termDays: 30, defaultSupplierWarrantyDays: 90, isTaxFiler: true }),
    ]);
    const { product } = await createProduct(appDb, {
      organizationId: tenant.org.id, name: 'Opening Balance B/F', productType: 'stock', defaultBusinessUnitId: businessUnit.id,
      salePriceMajor: 500, purchaseCostMajor: 200, lowStockThreshold: 0, trackLots: true, trackSerials: false,
      trackShelfExpiry: false, warrantyCapPolicy: 'capped_by_supplier', supplierWarrantyBufferDays: 0,
    });

    /* Seed a regular supplier bill on cutover date to prove opening AP dedupe ignores ordinary bills */
    const regularBill = await postJson(app, '/api/purchases/bills', {
      supplierId: supplier.id, billDate: cutover, lines: [{ productId: product.id, qty: 2, unitCostMajor: 200 }],
    });

    expect(regularBill.status, await regularBill.clone().text()).toBe(201);

    /* 1. Import 3 distinct historical invoices for the SAME customer on one cutover batch */
    const custCsv = [
      'accountNumber,invoiceNo,invoiceDate,dueDate,amount,divisionCode',
      `${customer.accountNumber},INV-9692,18-05-2026,25-05-2026,925,MOB`,
      `${customer.accountNumber},INV-9876,2026-06-05,2026-06-15,19540,MOB`,
      `${customer.accountNumber},INV-10298,2026-06-28,2026-07-10,5000,MOB`,
    ].join('\n');
    const custImp = await postJson(app, '/api/platform/import', {
      entityType: 'customer_opening_balances', entryDate: cutover, csvText: custCsv,
    }, `w2-cob-${suffix}`);

    expect(custImp.status, await custImp.clone().text()).toBe(201);

    /* 2. Import 2 distinct historical bills for the SAME supplier on the same cutover date */
    const supCsv = [
      'accountNumber,billNo,billDate,dueDate,amount,divisionCode',
      `${supplier.accountNumber},BILL-4401,2026-05-10,2026-05-25,12000,MOB`,
      `${supplier.accountNumber},BILL-4402,2026-06-20,2026-07-05,8000,MOB`,
    ].join('\n');
    const supImp = await postJson(app, '/api/platform/import', {
      entityType: 'supplier_opening_balances', entryDate: cutover, csvText: supCsv,
    }, `w2-sob-${suffix}`);

    expect(supImp.status, await supImp.clone().text()).toBe(201);

    /* 3. Duplicate bill-wise re-import rejected cleanly */
    const dupImp = await postJson(app, '/api/platform/import', {
      entityType: 'customer_opening_balances', entryDate: cutover,
      csvText: `accountNumber,invoiceNo,invoiceDate,amount,divisionCode\n${customer.accountNumber},inv-9692,2026-05-18,925,MOB`,
    }, `w2-dup-${suffix}`);

    expect(dupImp.status).toBe(400);

    /* Verify OB numbering, origin, zero invoice lines, and initialized FX txn fields */
    const dbCheck = await withTenantTx(appDb, tenant.org.id, async (tx) => {
      const invs = await tx.select().from(salesInvoices).where(eq(salesInvoices.origin, 'opening_balance'));
      const lines = await tx.select().from(salesInvoiceLines);
      const bills = await tx.select().from(supplierBills).where(eq(supplierBills.origin, 'opening_balance'));

      return { invs, lines, bills };
    });

    expect(dbCheck.invs).toHaveLength(3);
    expect(dbCheck.invs.every((i) => i.invoiceNumber.startsWith('OB-'))).toBe(true);
    expect(dbCheck.lines).toHaveLength(0);
    expect(dbCheck.bills).toHaveLength(2);
    expect(dbCheck.bills.every((b) => b.billNumber.startsWith('OB-') && b.totalTxnMinor === b.totalMinor && b.balanceDueTxnMinor === b.balanceDueMinor)).toBe(true);

    /* 4. Standalone GL reversal is blocked; subledger void succeeds and permits clean re-import */
    const obInv1 = dbCheck.invs.find((i) => i.reference === 'INV-9692');

    expect(obInv1?.journalEntryId).toBeTruthy();
    expect((await postJson(app, `/api/accounting/journals/${obInv1?.journalEntryId}/reverse`, { reversalDate: cutover, reason: 'test' })).status).toBe(409);
    expect((await postJson(app, `/api/sales/invoices/${obInv1?.id}/void`, { voidDate: cutover, reason: 'wrong amt' }, `w2-void-${suffix}`)).status).toBe(200);

    const reImp = await postJson(app, '/api/platform/import', {
      entityType: 'customer_opening_balances', entryDate: cutover,
      csvText: `accountNumber,invoiceNo,invoiceDate,dueDate,amount,divisionCode\n${customer.accountNumber},INV-9692,18-05-2026,25-05-2026,925,MOB`,
    }, `w2-reimp-${suffix}`);

    expect(reImp.status, await reImp.clone().text()).toBe(201);

    /* 5. Customer & Supplier Statements + Khata Timeline label opening rows cleanly and hide dummy items */
    const custStmt = (await (await app.request(`/api/sales/customers/${customer.id}/statement?detailed=1`)).json()) as {
      closingBalance: number;
      rows: Array<{ details: string; items?: unknown[] }>;
    };

    expect(custStmt.closingBalance).toBe(25465);
    expect(custStmt.rows.some((r) => r.details === 'Opening Balance · INV-9692')).toBe(true);
    expect(custStmt.rows.some((r) => r.details === 'Sale Invoice' || r.details === 'Journal / Reversal')).toBe(false);
    expect(custStmt.rows.every((r) => (r.items ?? []).length === 0)).toBe(true);

    const timeline = (await (await app.request(`/api/khata/customers/${customer.id}/timeline?limit=50`)).json()) as {
      rows: Array<{ details: string }>;
    };

    expect(timeline.rows.some((r) => r.details === 'Opening Balance · INV-9876')).toBe(true);

    const supStmt = (await (await app.request(`/api/purchases/suppliers/${supplier.id}/statement`)).json()) as {
      rows: Array<{ details: string }>;
    };

    expect(supStmt.rows.some((r) => r.details === 'Opening Balance · BILL-4401')).toBe(true);

    /* 6. Pre-cutover aging = 0 (matches GL); on cutover aging buckets accurately by historical dueDate */
    const preAging = await runReport<{ total: number }>(app, { engineId: 'receivables_aging', toDate: '2026-06-20' });

    expect(preAging.rows).toHaveLength(0);

    const cutoverAging = await runReport<{ current: number; d1To30: number; d31To60: number; total: number }>(app, {
      engineId: 'receivables_aging', toDate: cutover,
    });

    expect(cutoverAging.rows).toHaveLength(1);
    expect(cutoverAging.rows[0]).toMatchObject({ current: 5000, d1To30: 19540, d31To60: 925, total: 25465 });

    /* 7. Activity & Tax reports exclude opening balances completely */
    const periodBody = { fromDate: '2026-01-01', toDate: '2026-12-31' };
    const salesReg = await runReport(app, { engineId: 'sales_register', ...periodBody });
    const billsReg = await runReport<{ total: number }>(app, { engineId: 'purchase_payables', presetName: 'Purchase Bills/Credits (By Supplier)', ...periodBody });
    const gstRep = await runReport<{ total: number }>(app, { engineId: 'tax_compliance', presetName: 'GST Return Summary', ...periodBody });
    const salesPivot = await runReport(app, { engineId: 'analytical_crosstab', dataset: 'sales', year: 2026 });
    const annexJ = (await (await app.request('/api/tax/iris/annex-j?fromDate=2026-01-01&toDate=2026-12-31')).json()) as {
      rows: Array<{ billCount: number; taxablePurchases: number }>;
    };

    expect(salesReg.rows).toHaveLength(0);
    expect(billsReg.rows).toHaveLength(1);
    expect(billsReg.rows[0]?.total).toBe(400);
    expect(gstRep.rows).toHaveLength(1);
    expect(salesPivot.rows).toHaveLength(0);
    expect(annexJ.rows[0]).toMatchObject({ billCount: 1, taxablePurchases: 400 });

    /* 8. Tranche receipt and Supplier payment settle opening docs cleanly */
    const payCust = await postJson(app, '/api/sales/tranches', {
      customerId: customer.id, paymentDate: '2026-07-02', bankAccountCode: '230901',
      allocationMode: 'pro_rata', amountMajor: 10000,
    }, `w2-tr-${suffix}`);

    expect(payCust.status, await payCust.clone().text()).toBe(201);

    const obBill1 = dbCheck.bills.find((b) => b.reference === 'BILL-4401');
    const paySup = await postJson(app, '/api/purchases/payments', {
      supplierId: supplier.id, billId: obBill1?.id, paymentDate: '2026-07-02',
      bankAccountCode: '230901', allocationMode: 'pro_rata', amountMajor: 5000,
    }, `w2-vp-${suffix}`);

    expect(paySup.status, await paySup.clone().text()).toBe(201);

    const [settledBill] = await withTenantTx(appDb, tenant.org.id, (tx) =>
      tx.select().from(supplierBills).where(and(eq(supplierBills.id, obBill1?.id ?? ''), eq(supplierBills.organizationId, tenant.org.id)))
    );

    expect(settledBill?.balanceDueMinor).toBe(700000n);
    expect(settledBill?.balanceDueTxnMinor).toBe(700000n);

    const tb = (await (await app.request('/api/accounting/statements?basis=accrual')).json()) as {
      trialBalance: { isBalanced: boolean };
      profitAndLoss: { revenue: number };
    };

    expect(tb.trialBalance.isBalanced).toBe(true);
    expect(tb.profitAndLoss.revenue).toBe(0);
  });
});
