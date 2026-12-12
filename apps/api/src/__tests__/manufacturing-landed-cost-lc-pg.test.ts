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

describe.skipIf(!process.env.RUN_PG_TESTS)('BOM Assembly (ASM), Landed Costs (LND) & Letters of Credit (LC)', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('runs multi-level BOM ASM, allocates LND with sold-qty COGS catch-up, settles LC with FX loss, and ties TB', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const tenant = await bootstrapTenantOrg(adminDb, { name: `MfgCo ${suffix}`, slug: `mfg-${suffix}` });
    const ownerId = await ensureOrgOwnerUser(adminDb, tenant.org.id, `mfg-${suffix}@tezaccount.pk`);
    const app = createApp({
      db: appDb,
      adminDb,
      resolveSession: async () => ({
        organizationId: tenant.org.id,
        actorId: ownerId,
        actorRole: 'owner',
        canOverrideWarranty: true,
        isOrgAdmin: true,
      }),
    });

    const [{ businessUnit }, { supplier }, { customer }] = await Promise.all([
      createBusinessUnit(appDb, { organizationId: tenant.org.id, code: 'MFG', name: 'Assembly', colorHex: '#0F766E', priorityRank: 1, isDefault: true }),
      createSupplier(appDb, { organizationId: tenant.org.id, businessName: 'Shenzhen Components', termDays: 30, defaultSupplierWarrantyDays: 90, isTaxFiler: true }),
      createCustomer(appDb, { organizationId: tenant.org.id, businessName: 'Lahore Retail', termDays: 15, defaultDiscountPct: 0, isTaxFiler: true }),
    ]);

    const [{ product: cell }, { product: casing }, { product: powerBank }] = await Promise.all([
      createProduct(appDb, { organizationId: tenant.org.id, name: 'Li-Ion Cell', productType: 'stock', defaultBusinessUnitId: businessUnit.id, salePriceMajor: 400, purchaseCostMajor: 200, lowStockThreshold: 5, trackLots: true, trackSerials: false, trackShelfExpiry: false, warrantyCapPolicy: 'none', supplierWarrantyBufferDays: 0 }),
      createProduct(appDb, { organizationId: tenant.org.id, name: 'ABS Casing', productType: 'stock', defaultBusinessUnitId: businessUnit.id, salePriceMajor: 300, purchaseCostMajor: 100, lowStockThreshold: 5, trackLots: true, trackSerials: false, trackShelfExpiry: false, warrantyCapPolicy: 'none', supplierWarrantyBufferDays: 0 }),
      createProduct(appDb, { organizationId: tenant.org.id, name: '20000mAh PowerBank', productType: 'stock', defaultBusinessUnitId: businessUnit.id, salePriceMajor: 3500, purchaseCostMajor: 1500, lowStockThreshold: 2, trackLots: true, trackSerials: false, trackShelfExpiry: false, warrantyCapPolicy: 'none', supplierWarrantyBufferDays: 0 }),
    ]);

    /* Seed raw materials */
    expect((await postJson(app, '/api/purchases/bills', {
      supplierId: supplier.id,
      billDate: today,
      lines: [
        { productId: cell.id, qty: 10, unitCostMajor: 200, taxRatePct: 0 },
        { productId: casing.id, qty: 10, unitCostMajor: 100, taxRatePct: 0 },
      ],
    })).status).toBe(201);

    /* Create PowerBank BOM recipe */
    const bomRes = await postJson(app, '/api/manufacturing/boms', {
      code: 'BOM-PB20',
      name: '20000mAh Assembly',
      finishedProductId: powerBank.id,
      yieldQtyBase: 1,
      laborCostMajor: 300,
      overheadCostMajor: 200,
      expectedWastagePct: 0,
      components: [
        { productId: cell.id, qtyPerBatch: 2, wastagePct: 0 },
        { productId: casing.id, qtyPerBatch: 1, wastagePct: 0 },
      ],
    });
    expect(bomRes.status).toBe(201);
    const { bom } = (await bomRes.json()) as { bom: { id: string } };

    /* Produce 4 PowerBanks via ASM */
    const asmRes = await postJson(app, '/api/manufacturing/assembly-jobs', {
      bomId: bom.id,
      jobDate: today,
      qtyProduced: 4,
    });
    expect(asmRes.status).toBe(201);
    const { assemblyJob } = (await asmRes.json()) as { assemblyJob: { totalCost: number; unitCost: number; outputLayerId: string } };
    expect(assemblyJob.totalCost).toBe(4000);
    expect(assemblyJob.unitCost).toBe(1000);

    /* Sell 1 unit before landed cost */
    expect((await postJson(app, '/api/sales/invoices', {
      customerId: customer.id,
      invoiceDate: today,
      lines: [{ productId: powerBank.id, qty: 1, unitPriceMajor: 3500, taxRatePct: 0 }],
    })).status).toBe(201);

    const statement = await postJson(app, '/api/reports/run', {
      engineId: 'inventory_valuation', presetName: 'Finished Products Stock Statement', fromDate: today, toDate: today,
    });

    expect(await statement.json()).toMatchObject({
      report: { rows: [{ product: '20000mAh PowerBank', opening: 0, produced: 4, received: 0, issued: 1, closing: 3 }] },
    });

    const lndRes = await postJson(app, '/api/manufacturing/landed-costs', {
      date: today,
      reference: 'BL-KHI-99',
      allocationMethod: 'by_value',
      totalChargesMajor: 400,
      targetCostLayerIds: [assemblyJob.outputLayerId],
    });
    expect(lndRes.status).toBe(201);
    const { landedCost } = (await lndRes.json()) as { landedCost: { capitalized: number; cogsCatchup: number } };
    expect(landedCost.capitalized).toBe(300);
    expect(landedCost.cogsCatchup).toBe(100);

    /* Open, utilize, and settle USD LC */
    const lcRes = await postJson(app, '/api/manufacturing/lcs', {
      lcNumber: `LC-${suffix}`,
      supplierId: supplier.id,
      currencyCode: 'USD',
      amountMajor: 1000,
      exchangeRate: 278,
      marginDepositMajor: 50000,
      bankChargesMajor: 1500,
      bankAccountCode: NOMINAL_CODES.CURRENT_BANK,
      openDate: today,
      maturityDate: '2027-03-01',
    });
    expect(lcRes.status).toBe(201);
    const { lc } = (await lcRes.json()) as { lc: { id: string; status: string } };
    expect(lc.status).toBe('margin_funded');

    expect((await postJson(app, `/api/manufacturing/lcs/${lc.id}/utilize`, { date: today })).status).toBe(200);
    const settleRes = await postJson(app, `/api/manufacturing/lcs/${lc.id}/settle`, {
      settledDate: today,
      settlementRate: 282,
      bankChargesMajor: 500,
    });
    expect(settleRes.status).toBe(200);
    const settled = (await settleRes.json()) as { lc: { status: string; fxLoss: number; netBankOutflow: number } };
    expect(settled.lc.status).toBe('settled');
    expect(settled.lc.fxLoss).toBe(4000);
    expect(settled.lc.netBankOutflow).toBe(232500);

    /* Terminal LC cannot be settled twice */
    expect((await postJson(app, `/api/manufacturing/lcs/${lc.id}/settle`, { settledDate: today, settlementRate: 283 })).status).toBe(409);

    const stmts = await getAccountingStatements(appDb, tenant.org.id, 'accrual');
    expect(stmts.trialBalance.isBalanced).toBe(true);
  });
});
