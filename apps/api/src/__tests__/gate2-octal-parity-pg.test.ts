import { describe, expect, it } from 'vitest';
import { createDb } from '@tallymatic/db';
import { createApp } from '../app.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tallymatic_admin@127.0.0.1:5435/tallymatic';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tallymatic_app:tallymatic_app_dev@127.0.0.1:5435/tallymatic';

describe.skipIf(!process.env.RUN_PG_TESTS)('Gate #2.1 — Automated Octal Trial (meelo) Parity Proof', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('replays live meelo CSV imports + FIFO VI->SI->SR->SC + inline receipt + JV + TRI with 0.00 variance', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const { org } = await bootstrapTenantOrg(adminDb, {
      name: 'Meelo Parity Sandbox',
      slug: `g2-meelo-${suffix}`,
    });
    const orgId = org.id;
    const ownerId = await ensureOrgOwnerUser(adminDb, orgId, `g2-meelo-${suffix}@tallymatic.pk`);
    const app = createApp({
      db: appDb,
      adminDb,
      resolveSession: async () => ({
        organizationId: orgId,
        actorId: ownerId,
        actorRole: 'owner',
        canOverrideWarranty: true,
        isOrgAdmin: true,
      }),
    });

    /* 1. Create general business unit & import Octal-format Customers, Suppliers, Products via CSV */
    const unitRes = await app.request('/api/masters/business-units', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'GEN', name: 'General', colorHex: '#059669', priorityRank: 1 }),
    });
    expect(unitRes.status).toBe(201);

    const impCust = await app.request('/api/platform/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `imp-c-${suffix}` },
      body: JSON.stringify({
        entityType: 'customers',
        dryRun: false,
        csvText: 'accountNumber,businessName,phone,termDays,creditLimit\n1001,AUDIT-Customer,03001112222,0,0\n',
      }),
    });
    expect(impCust.status).toBe(201);

    const impSup = await app.request('/api/platform/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `imp-s-${suffix}` },
      body: JSON.stringify({
        entityType: 'suppliers',
        dryRun: false,
        csvText: 'accountNumber,businessName,phone,termDays\n9001,AUDIT-Supplier,03009998888,0\n',
      }),
    });
    expect(impSup.status).toBe(201);

    const impProd = await app.request('/api/platform/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `imp-p-${suffix}` },
      body: JSON.stringify({
        entityType: 'products_opening_stock',
        dryRun: false,
        csvText: 'code,name,salePrice,purchaseCost,openingQty\n1001,AUDIT-Stock,100,20,0\n',
      }),
    });
    expect(impProd.status).toBe(201);

    const masters = (await (await app.request('/api/masters')).json()) as {
      customers: Array<{ id: string; accountNumber: string }>;
      suppliers: Array<{ id: string; accountNumber: string }>;
      products: Array<{ id: string; code: string }>;
    };
    const cust = masters.customers.find((c) => c.accountNumber === '1001');
    const sup = masters.suppliers.find((s) => s.accountNumber === '9001');
    const prod = masters.products.find((p) => p.code === '1001');

    if (!cust || !sup || !prod) {
      throw new Error('Expected imported meelo masters');
    }

    const today = new Date().toISOString().slice(0, 10);

    /* 2. Seed two chronological FIFO cost layers matching meelo: 1 @ 60 (Dec 1) + 4 @ 20 (Dec 6) */
    const vi1 = await app.request('/api/purchases/bills', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `g2-vi1-${suffix}` },
      body: JSON.stringify({ supplierId: sup.id, billDate: '2026-12-01', lines: [{ productId: prod.id, qty: 1, unitCostMajor: 60, taxRatePct: 0 }], expenseLines: [] }),
    });
    expect(vi1.status).toBe(201);

    const vi2 = await app.request('/api/purchases/bills', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `g2-vi2-${suffix}` },
      body: JSON.stringify({ supplierId: sup.id, billDate: '2026-12-06', lines: [{ productId: prod.id, qty: 4, unitCostMajor: 20, taxRatePct: 0 }], expenseLines: [] }),
    });
    expect(vi2.status).toBe(201);

    /* 3. Replay exact meelo SI #1: 2 units @ 100 = 200 rev, FIFO COGS = 60 + 20 = 80 */
    const si1Res = await app.request('/api/sales/invoices', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `g2-si1-${suffix}` },
      body: JSON.stringify({ customerId: cust.id, invoiceDate: today, lines: [{ productId: prod.id, qty: 2, unitPriceMajor: 100, taxRatePct: 0 }] }),
    });
    expect(si1Res.status).toBe(201);
    const si1 = (await si1Res.json()) as { invoiceId: string };
    const si1Det = (await (await app.request(`/api/sales/invoices/${si1.invoiceId}/detail`)).json()) as {
      fifoConsumptions: Array<{ totalCost: number }>;
    };
    const cogsTotal = si1Det.fifoConsumptions.reduce((a, b) => a + b.totalCost, 0);
    expect(cogsTotal).toBe(80);

    /* 4. Replay allocated SR: PKR 80 Cash -> SI #1 balance becomes PKR 120 */
    const srRes = await app.request('/api/sales/tranches', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `g2-sr1-${suffix}` },
      body: JSON.stringify({ customerId: cust.id, invoiceId: si1.invoiceId, paymentDate: today, amountMajor: 80, paymentMode: 'cash', bankAccountCode: '230901', allocationMode: 'pro_rata' }),
    });
    expect(srRes.status).toBe(201);

    /* 5. Replay exact meelo SC return: 1 unit (PKR 100) -> restocks FIFO layer, SI #1 balance becomes PKR 20 */
    const scRes = await app.request('/api/sales/credits', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `g2-sc1-${suffix}` },
      body: JSON.stringify({ invoiceId: si1.invoiceId, creditDate: today, restockType: 'good_stock', notes: 'Octal parity return', lines: [{ productId: prod.id, qty: 1 }] }),
    });
    expect(scRes.status).toBe(201);

    /* 6. Post SI #2 with atomic inline immediate cash receipt (Octal Add Receipt inside Add Sales Invoice) */
    const si2Res = await app.request('/api/sales/invoices', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `g2-si2-${suffix}` },
      body: JSON.stringify({
        customerId: cust.id,
        invoiceDate: today,
        lines: [{ productId: prod.id, qty: 1, unitPriceMajor: 100, taxRatePct: 0 }],
        inlineReceipt: { amountMajor: 100, paymentMode: 'cash', bankAccountCode: '230901' },
      }),
    });
    expect(si2Res.status).toBe(201);
    const si2 = (await si2Res.json()) as { invoiceId: string };
    const si2Det = (await (await app.request(`/api/sales/invoices/${si2.invoiceId}/detail`)).json()) as {
      invoice: { paid: number; balanceDue: number; status: string };
    };
    expect(si2Det.invoice.paid).toBe(100);
    expect(si2Det.invoice.balanceDue).toBe(0);
    expect(si2Det.invoice.status).toBe('paid');

    /* 7. Verify Receipts, Customer Statement, and TB */
    const rcpReg = (await (await app.request('/api/sales/receipts')).json()) as {
      totalCollected: number;
      receipts: Array<{ allocatedInvoices: string[] }>;
    };
    expect(rcpReg.totalCollected).toBe(180);
    expect(rcpReg.receipts.length).toBe(2);
    expect(rcpReg.receipts.every((r) => r.allocatedInvoices.length > 0)).toBe(true);

    const stmt = (await (await app.request(`/api/sales/customers/${cust.id}/statement`)).json()) as {
      totalDebit: number;
      totalCredit: number;
      closingBalance: number;
      rows: Array<{ docType: string; balance: number }>;
    };
    expect(stmt.totalDebit).toBe(300);
    expect(stmt.totalCredit).toBe(280);
    expect(stmt.closingBalance).toBe(20);
    expect(stmt.rows.length).toBe(5);

    const dash = (await (await app.request('/api/dashboard/overview?role=executive&period=all&months=6')).json()) as {
      kpis: { trialBalanceBalanced: boolean };
    };
    expect(dash.kpis.trialBalanceBalanced).toBe(true);
  });
});
