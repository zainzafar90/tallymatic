import { performance } from 'node:perf_hooks';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { computeProfitAndLoss, computeTrialBalance, type LedgerAccount } from '@tallymatic/accounting-core';
import { createDb, journalEntries, journalLines, stockLots, withTenantTx } from '@tallymatic/db';
import type { AccountCategory } from '@tallymatic/shared';
import { todayIsoDate } from '../infra/tenant-context.js';
import { assembleJournalEntries } from '../modules/ledger/accounting-rows.helper.js';
import { deriveProfitAndLossFromTb, queryAccrualTrialBalanceSqlTx } from '../modules/ledger/ledger-sql-aggregate.helper.js';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { createStressApp, getReq, postJson, seedScaleTenant } from './perf-load-stress.helper.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tallymatic_admin@127.0.0.1:5435/tallymatic';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tallymatic_app:tallymatic_app_dev@127.0.0.1:5435/tallymatic';

describe.skipIf(!process.env.RUN_PG_TESTS)('PostgreSQL 17 Performance, Concurrent Load & Stress Suite', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('handles 50 concurrent mixed writes & reads with zero deadlocks, unique invoice numbers, exact FIFO stock, and balanced TB', async () => {
    const today = todayIsoDate();
    const { org, app, suffix } = await createStressApp(adminDb, appDb, 'storm');
    const unit = (await (await postJson(app, '/api/masters/business-units', { code: 'STR', name: 'Stress Unit', priorityRank: 1 })).json()) as { businessUnit: { id: string } };
    const sup = (await (await postJson(app, '/api/masters/suppliers', { businessName: 'Stress Vendor', termDays: 15 })).json()) as { supplier: { id: string } };
    const cust = (await (await postJson(app, '/api/masters/customers', { businessName: 'Stress Buyer', termDays: 15, creditLimitMajor: '9999999' })).json()) as { customer: { id: string } };
    const prod = (await (await postJson(app, '/api/masters/products', { code: `ST-${suffix.slice(-4)}`, name: 'Hot Charger', purchaseCostMajor: '1000', salePriceMajor: '2000', defaultBusinessUnitId: unit.businessUnit.id })).json()) as { product: { id: string } };

    expect((await postJson(app, '/api/purchases/bills', {
      supplierId: sup.supplier.id, billDate: today,
      lines: [{ productId: prod.product.id, qty: 60, unitCostMajor: '1000', taxRatePct: 0 }],
    }, `vi-${suffix}`)).status).toBe(201);

    const seededIds: string[] = [];

    for (let i = 0; i < 10; i += 1) {
      const res = await postJson(app, '/api/sales/invoices', {
        customerId: cust.customer.id, invoiceDate: today,
        lines: [{ productId: prod.product.id, qty: 1, unitPriceMajor: '2000', taxRatePct: 0 }],
      }, `seed-si-${suffix}-${i}`);

      expect(res.status).toBe(201);
      seededIds.push(((await res.json()) as { invoiceId: string }).invoiceId);
    }

    const invTasks = Array.from({ length: 20 }, (_, i) =>
      postJson(app, '/api/sales/invoices', {
        customerId: cust.customer.id, invoiceDate: today, reference: `STORM-${i}`,
        lines: [{ productId: prod.product.id, qty: 1, unitPriceMajor: '2000', taxRatePct: 0 }],
      }, `storm-si-${suffix}-${i}`).then(async (r) => ({ kind: 'SI', status: r.status, body: r.ok ? await r.json() : await r.text() }))
    );
    const rcpTasks = seededIds.map((invId, i) =>
      postJson(app, '/api/sales/tranches', {
        customerId: cust.customer.id, invoiceId: invId, paymentDate: today, amountMajor: 1000,
        paymentMode: 'cash', bankAccountCode: NOMINAL_CODES.CASH_ON_HAND, allocationMode: 'pro_rata',
      }, `storm-sr-${suffix}-${i}`).then((r) => ({ kind: 'SR', status: r.status }))
    );
    const readPaths = ['/api/dashboard/overview', '/api/accounting/statements', '/api/sales/invoices', '/api/khata/overview'];
    const readTasks = Array.from({ length: 20 }, (_, i) =>
      getReq(app, readPaths[i % readPaths.length] ?? '/api/dashboard/overview').then((r) => ({ kind: 'READ', status: r.status }))
    );
    const results = await Promise.all([...invTasks, ...rcpTasks, ...readTasks]);

    const siOk = results.filter((r): r is { kind: string; status: number; body: { invoiceNumber: string } } => r.kind === 'SI' && r.status === 201);
    const srOk = results.filter((r) => r.kind === 'SR' && r.status === 201);
    const rdOk = results.filter((r) => r.kind === 'READ' && r.status === 200);

    expect(siOk).toHaveLength(20);
    expect(new Set(siOk.map((r) => r.body.invoiceNumber)).size).toBe(20);
    expect(srOk).toHaveLength(10);
    expect(rdOk).toHaveLength(20);

    const lots = await withTenantTx(appDb, org.id, (tx) => tx.select().from(stockLots).where(eq(stockLots.productId, prod.product.id)));

    expect(lots.reduce((s, l) => s + Number(l.qtyRemainingBase), 0)).toBe(30);
    const stmt = (await (await app.request('/api/accounting/statements')).json()) as { trialBalance: { isBalanced: boolean } };

    expect(stmt.trialBalance.isBalanced).toBe(true);
  });

  it('prevents overselling, receipt over-allocation, and double-voiding under concurrent race storms', async () => {
    const today = todayIsoDate();
    const { org, app, suffix } = await createStressApp(adminDb, appDb, 'race');
    const unit = (await (await postJson(app, '/api/masters/business-units', { code: 'RC', name: 'Race Unit', priorityRank: 1 })).json()) as { businessUnit: { id: string } };
    const sup = (await (await postJson(app, '/api/masters/suppliers', { businessName: 'Race Vendor', termDays: 15 })).json()) as { supplier: { id: string } };
    const cust = (await (await postJson(app, '/api/masters/customers', { businessName: 'Race Buyer', termDays: 15, creditLimitMajor: '9999999' })).json()) as { customer: { id: string } };
    const scarce = (await (await postJson(app, '/api/masters/products', { code: `SC-${suffix.slice(-4)}`, name: 'Scarce OLED', purchaseCostMajor: '2000', salePriceMajor: '5000', defaultBusinessUnitId: unit.businessUnit.id })).json()) as { product: { id: string } };
    const reg = (await (await postJson(app, '/api/masters/products', { code: `RG-${suffix.slice(-4)}`, name: 'Battery', purchaseCostMajor: '2000', salePriceMajor: '5000', defaultBusinessUnitId: unit.businessUnit.id })).json()) as { product: { id: string } };

    expect((await postJson(app, '/api/purchases/bills', {
      supplierId: sup.supplier.id, billDate: today,
      lines: [
        { productId: scarce.product.id, qty: 8, unitCostMajor: '2000', taxRatePct: 0 },
        { productId: reg.product.id, qty: 10, unitCostMajor: '2000', taxRatePct: 0 },
      ],
    }, `r-vi-${suffix}`)).status).toBe(201);

    /* Oversell race: 12 concurrent 1-unit invoices for 8 units */
    const overRes = await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        postJson(app, '/api/sales/invoices', {
          customerId: cust.customer.id, invoiceDate: today,
          lines: [{ productId: scarce.product.id, qty: 1, unitPriceMajor: '5000', taxRatePct: 0 }],
        }, `over-${suffix}-${i}`).then((r) => r.status)
      )
    );

    expect(overRes.filter((s) => s === 201)).toHaveLength(8);
    expect(overRes.filter((s) => s >= 400 && s < 500)).toHaveLength(4);
    expect(overRes.filter((s) => s >= 500)).toHaveLength(0);
    const scarceLots = await withTenantTx(appDb, org.id, (tx) => tx.select().from(stockLots).where(eq(stockLots.productId, scarce.product.id)));

    expect(scarceLots.reduce((s, l) => s + Number(l.qtyRemainingBase), 0)).toBe(0);

    /* Receipt race: 6 concurrent PKR 4,000 receipts on one PKR 10,000 invoice */
    const invA = (await (await postJson(app, '/api/sales/invoices', {
      customerId: cust.customer.id, invoiceDate: today,
      lines: [{ productId: reg.product.id, qty: 2, unitPriceMajor: '5000', taxRatePct: 0 }],
    }, `si-a-${suffix}`)).json()) as { invoiceId: string };
    const rcpStatuses = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        postJson(app, '/api/sales/tranches', {
          customerId: cust.customer.id, invoiceId: invA.invoiceId, paymentDate: today, amountMajor: 4000,
          paymentMode: 'cash', bankAccountCode: NOMINAL_CODES.CASH_ON_HAND, allocationMode: 'pro_rata',
        }, `sr-r-${suffix}-${i}`).then((r) => r.status)
      )
    );

    expect(rcpStatuses.filter((s) => s >= 500)).toHaveLength(0);
    const detA = (await (await app.request(`/api/sales/invoices/${invA.invoiceId}/detail`)).json()) as { invoice: { paid: number; balanceDue: number; status: string } };

    expect(detA.invoice.paid).toBe(10000);
    expect(detA.invoice.balanceDue).toBe(0);
    expect(detA.invoice.status).toBe('paid');

    /* Double-void race: 5 concurrent void attempts on one 3-unit invoice */
    const invB = (await (await postJson(app, '/api/sales/invoices', {
      customerId: cust.customer.id, invoiceDate: today,
      lines: [{ productId: reg.product.id, qty: 3, unitPriceMajor: '5000', taxRatePct: 0 }],
    }, `si-b-${suffix}`)).json()) as { invoiceId: string };
    const voidStatuses = await Promise.all(
      Array.from({ length: 5 }, (_, i) =>
        postJson(app, `/api/sales/invoices/${invB.invoiceId}/void`, { reason: `Dup void ${i}` }, `vd-${suffix}-${i}`).then((r) => r.status)
      )
    );

    expect(voidStatuses.filter((s) => s === 200)).toHaveLength(1);
    expect(voidStatuses.filter((s) => s >= 400 && s < 500)).toHaveLength(4);
    expect(voidStatuses.filter((s) => s >= 500)).toHaveLength(0);
    const regLots = await withTenantTx(appDb, org.id, (tx) => tx.select().from(stockLots).where(eq(stockLots.productId, reg.product.id)));

    expect(regLots.reduce((s, l) => s + Number(l.qtyRemainingBase), 0)).toBe(8);
    const stmt = (await (await app.request('/api/accounting/statements')).json()) as { trialBalance: { isBalanced: boolean } };

    expect(stmt.trialBalance.isBalanced).toBe(true);
  });

  it('matches JS trial balance bit-for-bit via SQL aggregation and serves 24 concurrent reads fast on a 300-SKU tenant', async () => {
    const today = todayIsoDate();
    const { org, app } = await createStressApp(adminDb, appDb, 'scale');
    const { acctRows } = await seedScaleTenant(appDb, org.id, today);

    await withTenantTx(appDb, org.id, async (tx) => {
      const [allEntries, allLines] = await Promise.all([
        tx.select().from(journalEntries).where(eq(journalEntries.organizationId, org.id)),
        tx.select().from(journalLines).where(eq(journalLines.organizationId, org.id)),
      ]);
      const catalog = new Map<string, LedgerAccount>(acctRows.map((a) => [a.code, { code: a.code, name: a.name, category: a.category as AccountCategory }]));
      const jsEntries = assembleJournalEntries(allEntries, allLines, new Map(acctRows.map((a) => [a.id, a.code])));
      const jsTb = computeTrialBalance(jsEntries, catalog);
      const jsPnl = computeProfitAndLoss(jsEntries, catalog);
      const sqlTb = await queryAccrualTrialBalanceSqlTx(tx, { organizationId: org.id, acctRows });
      const sqlPnl = deriveProfitAndLossFromTb(sqlTb);

      expect(sqlTb.totalGrossDebitMinor).toBe(jsTb.totalGrossDebitMinor);
      expect(sqlTb.totalGrossCreditMinor).toBe(jsTb.totalGrossCreditMinor);
      expect(sqlTb.totalClosingDebitMinor).toBe(jsTb.totalClosingDebitMinor);
      expect(sqlTb.totalClosingCreditMinor).toBe(jsTb.totalClosingCreditMinor);
      expect(sqlTb.isBalanced).toBe(jsTb.isBalanced);
      expect(sqlTb.rows).toEqual(jsTb.rows);
      expect(sqlPnl).toEqual(jsPnl);
    });

    const t0 = performance.now();
    const calls = [
      () => getReq(app, '/api/dashboard/overview'),
      () => getReq(app, '/api/accounting/statements'),
      () => getReq(app, '/api/sales/invoices'),
      () => getReq(app, '/api/khata/overview'),
      () => postJson(app, '/api/reports/run', { engineId: 'financial_statements', presetName: 'Trial Balance', basis: 'accrual' }),
      () => postJson(app, '/api/reports/run', { engineId: 'receivables_aging', presetName: 'Aged Debtors Summary', toDate: today, basis: 'accrual' }),
    ];
    const burst = await Promise.all(
      Array.from({ length: 24 }, (_, i) => {
        const fn = calls[i % calls.length];

        return fn ? fn().then((r) => r.status) : Promise.resolve(500);
      })
    );

    expect(burst.every((s) => s === 200)).toBe(true);
    expect(performance.now() - t0).toBeLessThan(3500);
  });
});
