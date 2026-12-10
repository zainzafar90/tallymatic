import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb } from '@tezaccount/db';
import { createApp } from '../app.js';
import { todayIsoDate } from '../infra/tenant-context.js';
import { getAccountingStatements } from '../modules/ledger/accounting.query.js';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { createBusinessUnit } from '../modules/masters/business-unit-masters.service.js';
import { createCustomer } from '../modules/masters/customer-masters.service.js';
import { createProduct } from '../modules/masters/product-masters.service.js';
import { createSupplier } from '../modules/masters/supplier-masters.service.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tezaccount_admin@127.0.0.1:5435/tezaccount';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tezaccount_app:tezaccount_app_dev@127.0.0.1:5435/tezaccount';

function postJson(app: ReturnType<typeof createApp>, path: string, body: unknown) {
  return app.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Tax Depth, WHT Remittance, FBR Outbox & IRIS Annexes', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('creates GST/ADT/WHT rates, generates IRIS Annex H1 & J CSV/JSON, remits WHT to FBR, and enqueues FBR outbox', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const tenant = await bootstrapTenantOrg(adminDb, { name: `TaxCo ${suffix}`, slug: `tax-${suffix}` });
    const ownerId = await ensureOrgOwnerUser(adminDb, tenant.org.id, `tax-${suffix}@tezaccount.pk`);
    await adminDb.execute(sql`UPDATE organizations SET ntn = '1234567-8', stn = '1234567890123' WHERE id = ${tenant.org.id}`);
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

    const [{ businessUnit }, { supplier }, { customer }] = await Promise.all([
      createBusinessUnit(appDb, { organizationId: tenant.org.id, code: 'GEN', name: 'General', colorHex: '#0F766E', priorityRank: 1, isDefault: true }),
      createSupplier(appDb, { organizationId: tenant.org.id, businessName: 'Lahore Parts Dist', ntn: '42101-7788990-1', termDays: 30, defaultSupplierWarrantyDays: 90, isTaxFiler: true }),
      createCustomer(appDb, { organizationId: tenant.org.id, businessName: 'Gulberg Tech', ntn: '35202-1122334-5', termDays: 15, defaultDiscountPct: 0, isTaxFiler: false }),
    ]);
    const { product } = await createProduct(appDb, {
      organizationId: tenant.org.id,
      name: 'OLED Assembly 15 Pro',
      productType: 'stock',
      defaultBusinessUnitId: businessUnit.id,
      salePriceMajor: 10000,
      purchaseCostMajor: 6000,
      lowStockThreshold: 2,
      trackLots: true,
      trackSerials: false,
      trackShelfExpiry: false,
      warrantyCapPolicy: 'capped_by_supplier',
      supplierWarrantyBufferDays: 0,
    });

    expect(
      (await postJson(app, '/api/tax/rates', {
        taxType: 'GST',
        code: 'GST18',
        name: 'Standard Sales Tax 18%',
        ratePct: 18,
        additionalRatePct: 4,
        appliesToNonFiler: true,
        regionCode: 'PUNJAB',
      })).status
    ).toBe(201);

    expect(
      (await postJson(app, '/api/purchases/bills', {
        supplierId: supplier.id,
        billDate: today,
        lines: [{ productId: product.id, qty: 5, unitCostMajor: 6000, taxRatePct: 18 }],
      })).status
    ).toBe(201);

    expect(
      (await postJson(app, '/api/purchases/payments', {
        supplierId: supplier.id,
        paymentDate: today,
        amountMajor: 33400,
        whtMajor: 2000,
        bankAccountCode: NOMINAL_CODES.CURRENT_BANK,
        allocationMode: 'pro_rata',
      })).status
    ).toBe(201);

    const invRes = await postJson(app, '/api/sales/invoices', {
      customerId: customer.id,
      invoiceDate: today,
      lines: [{ productId: product.id, qty: 2, unitPriceMajor: 10000, taxRatePct: 18 }],
    });
    expect(invRes.status).toBe(201);
    const { invoiceId } = (await invRes.json()) as { invoiceId: string };

    const outboxRes = await postJson(app, '/api/tax/fiscal-outbox/enqueue', { invoiceId });
    expect(outboxRes.status).toBe(201);
    const outboxBody = (await outboxRes.json()) as { event: { status: string; fiscalMode: string } };
    expect(outboxBody.event.fiscalMode).toBe('off');
    expect(outboxBody.event.status).toBe('skipped_off');

    const overviewBefore = (await (await app.request('/api/tax/overview')).json()) as {
      summary: { outputGst: number; inputGst: number; whtPayable: number };
      rates: Array<{ code: string }>;
    };
    expect(overviewBefore.rates.some((r) => r.code === 'GST18')).toBe(true);
    expect(overviewBefore.summary.inputGst).toBe(5400);
    expect(overviewBefore.summary.outputGst).toBe(3600);
    expect(overviewBefore.summary.whtPayable).toBe(2000);

    const remitRes = await postJson(app, '/api/tax/wht-payments', {
      paymentDate: today,
      bankAccountCode: NOMINAL_CODES.CURRENT_BANK,
      amountMajor: 2000,
      taxPeriod: '2026-12',
      cprNumber: 'IT-20261206-9988',
    });
    expect(remitRes.status).toBe(201);

    const overviewAfter = (await (await app.request('/api/tax/overview')).json()) as {
      summary: { whtPayable: number };
    };
    expect(overviewAfter.summary.whtPayable).toBe(0);

    const h1Json = (await (await app.request('/api/tax/iris/annex-h1?fromDate=2020-01-01&toDate=2099-12-31')).json()) as {
      annex: string;
      rows: Array<{ productName: string; soldQty: number; outputSalesTax: number }>;
    };
    expect(h1Json.annex).toBe('H1');
    expect(h1Json.rows[0]?.soldQty).toBe(2);
    expect(h1Json.rows[0]?.outputSalesTax).toBe(3600);

    const h1Csv = await (await app.request('/api/tax/iris/annex-h1?fromDate=2020-01-01&toDate=2099-12-31&format=csv')).text();
    expect(h1Csv).toContain('hsCode,productCode,productName');
    expect(h1Csv).toContain('OLED Assembly 15 Pro');

    const jJson = (await (await app.request('/api/tax/iris/annex-j?fromDate=2020-01-01&toDate=2099-12-31')).json()) as {
      annex: string;
      rows: Array<{ supplierName: string; inputSalesTax: number; whtWithheld: number }>;
    };
    expect(jJson.annex).toBe('J');
    expect(jJson.rows[0]?.inputSalesTax).toBe(5400);
    expect(jJson.rows[0]?.whtWithheld).toBe(2000);

    const stmts = await getAccountingStatements(appDb, tenant.org.id, 'accrual');
    expect(stmts.trialBalance.isBalanced).toBe(true);
  });
});
