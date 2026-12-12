import { importReport } from '../modules/reports/import-report.js';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import {
  businessUnits, createDb, fixedAssets, inventoryCostLayers, products, supplierBills, suppliers, withTenantTx,
} from '@tezaccount/db';
import { todayIsoDate } from '../infra/tenant-context.js';
import { registerFixedAsset, runMonthlyDepreciation } from '../modules/fixed-assets/fixed-asset.service.js';
import { getFixedAssetsOverview } from '../modules/fixed-assets/fixed-assets.query.js';
import { listFxExposures } from '../modules/fx/fx-month-end.service.js';
import { getTrialBalanceFromPg } from '../modules/ledger/accounting.query.js';
import { postJournalInTx } from '../modules/ledger/journal-writer.js';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { postLandedCost } from '../modules/manufacturing/landed-cost.service.js';
import { settleLc, utilizeLc } from '../modules/manufacturing/lc-lifecycle.service.js';
import { openLetterOfCredit } from '../modules/manufacturing/lc.service.js';
import { voidSupplierBill } from '../modules/purchases/purchase-void.service.js';
import { createSupplierBill } from '../modules/purchases/supplier-bill.service.js';
import { bootstrapTenantOrg } from '../modules/tenant/bootstrap-tenant.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tezaccount_admin@127.0.0.1:5435/tezaccount';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tezaccount_app:tezaccount_app_dev@127.0.0.1:5435/tezaccount';

describe.skipIf(!process.env.RUN_PG_TESTS)('Phase 2 & 3 Imports (LC + Exact Landed Cost + Clearing Bill) & Fixed Assets (PG 17)', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('ties LC acceptance to linked USD bill, clears 120202 via clearing bill + exact landed cost, and handles credit & migrated assets', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const tenant = await bootstrapTenantOrg(adminDb, { name: `WholeCo ${suffix}`, slug: `whole-${suffix}` });
    const orgId = tenant.org.id;
    const branchId = tenant.branch.id;

    const { foreignSupId, agentSupId, prodAId, prodBId } = await withTenantTx(appDb, orgId, async (tx) => {
      const [unit] = await tx.insert(businessUnits).values({
        organizationId: orgId, code: 'MAIN', name: 'Main Division', isDefault: true, priorityRank: 1,
      }).returning({ id: businessUnits.id });
      const [sup1] = await tx.insert(suppliers).values({
        organizationId: orgId, accountNumber: `FSUP-${suffix}`, businessName: 'Guangzhou Export Co', currencyCode: 'USD', termDays: 30,
      }).returning({ id: suppliers.id });
      const [sup2] = await tx.insert(suppliers).values({
        organizationId: orgId, accountNumber: `CSUP-${suffix}`, businessName: 'Karachi Port Clearing', currencyCode: 'PKR', termDays: 15,
      }).returning({ id: suppliers.id });
      const [pA] = await tx.insert(products).values({
        organizationId: orgId, code: `PA-${suffix}`, sku: `PA-${suffix}`, name: 'LCD Panel Pro',
        defaultBusinessUnitId: unit?.id ?? null, purchaseCostMinor: 100_000n, salePriceMinor: 200_000n,
      }).returning({ id: products.id });
      const [pB] = await tx.insert(products).values({
        organizationId: orgId, code: `PB-${suffix}`, sku: `PB-${suffix}`, name: 'Battery Pack',
        defaultBusinessUnitId: unit?.id ?? null, purchaseCostMinor: 50_000n, salePriceMinor: 100_000n,
      }).returning({ id: products.id });

      await postJournalInTx(tx, {
        organizationId: orgId, branchId, voucherType: 'JN', entryDate: today, memo: 'Seed bank capital',
        lines: [
          { accountCode: NOMINAL_CODES.CURRENT_BANK, debitBaseMinor: 1_000_000_000n, creditBaseMinor: 0n },
          { accountCode: NOMINAL_CODES.OWNER_CAPITAL, debitBaseMinor: 0n, creditBaseMinor: 1_000_000_000n },
        ],
      });

      if (!sup1 || !sup2 || !pA || !pB) {
        throw new Error('Failed to seed fixtures');
      }

      return { foreignSupId: sup1.id, agentSupId: sup2.id, prodAId: pA.id, prodBId: pB.id };
    });

    /* 1. USD Import Bill ($10,000 @ 278.00 = PKR 2,780,000) across 2 products */
    const importBill = await createSupplierBill(appDb, {
      organizationId: orgId, supplierId: foreignSupId, billDate: today, currencyCode: 'USD', exchangeRate: '278.00000000',
      shipmentRef: 'CNT-09', allowOverbilling: false,
      lines: [
        { productId: prodAId, qty: 100, unitCostMajor: '60.00', taxRatePct: 0 },
        { productId: prodBId, qty: 100, unitCostMajor: '40.00', taxRatePct: 0 },
      ],
      expenseLines: [],
    });

    /* 2. Open $10,000 LC @ 275.00, utilize linked bill (reclassifies exact 2,780,000 -> zero AP residue), settle @ 280.00 */
    const openedLc = await openLetterOfCredit(appDb, {
      organizationId: orgId, lcNumber: `LC-${suffix}`, supplierId: foreignSupId, currencyCode: 'USD',
      amountMajor: '10000.00', exchangeRate: '275.00000000', linkedBillId: importBill.bill.id,
      shipmentRef: 'CNT-09', openDate: today, maturityDate: today,
    });

    await expect(
      settleLc(appDb, { organizationId: orgId, lcId: openedLc.lc.id, settledDate: today, settlementRate: '280.00000000' })
    ).rejects.toThrow(/utilize/i);

    const utilized = await utilizeLc(appDb, { organizationId: orgId, lcId: openedLc.lc.id, date: today });

    expect(utilized.lc.baseAmountMinor).toBe('278000000');

    const lcExposures = await listFxExposures(appDb, { organizationId: orgId, asOfDate: today });

    expect(lcExposures.exposures.some((e) => e.kind === 'lc_liability' && e.currencyCode === 'USD' && e.foreignBalance === -10000)).toBe(true);

    const [settledImportBill] = await withTenantTx(appDb, orgId, (tx) =>
      tx.select().from(supplierBills).where(eq(supplierBills.id, importBill.bill.id))
    );

    expect(settledImportBill?.status).toBe('paid');
    expect(settledImportBill?.balanceDueTxnMinor).toBe(0n);
    expect(settledImportBill?.balanceDueMinor).toBe(0n);

    const settledLc = await settleLc(appDb, {
      organizationId: orgId, lcId: openedLc.lc.id, settledDate: today, settlementRate: '280.00000000',
    });

    expect(settledLc.lc.fxLoss).toBe(20000);

    /* 3. Clearing-agent bill debits 120202, exact landed cost credits 120202 -> clearing nets to 0 */
    await createSupplierBill(appDb, {
      organizationId: orgId, supplierId: agentSupId, billDate: today, shipmentRef: 'CNT-09', allowOverbilling: false,
      lines: [],
      expenseLines: [
        { accountCode: NOMINAL_CODES.LANDED_COST_CLEARING, lineRole: 'landed_cost_clearing', description: 'Customs & Port Duty CNT-09', amountMajor: '150000.00', taxRatePct: 0 },
      ],
    });
    const layers = await withTenantTx(appDb, orgId, (tx) =>
      tx.select().from(inventoryCostLayers).where(eq(inventoryCostLayers.sourceId, importBill.bill.id))
    );
    const layerA = layers.find((l) => l.productId === prodAId);
    const layerB = layers.find((l) => l.productId === prodBId);

    if (!layerA || !layerB) {
      throw new Error('Expected 2 cost layers');
    }

    await postLandedCost(appDb, {
      organizationId: orgId, date: today, reference: 'GD-2026-09', shipmentRef: 'CNT-09',
      allocationMethod: 'exact', totalChargesMajor: '150000.00', targetCostLayerIds: [layerA.id, layerB.id],
      exactChargesByLayerMajor: { [layerA.id]: '100000.00', [layerB.id]: '50000.00' },
      creditAccountCode: NOMINAL_CODES.LANDED_COST_CLEARING,
    });

    const detail = (filters = {}) => withTenantTx(appDb, orgId, tx => importReport(tx, {
      organizationId: orgId, engineId: 'landed_cost_lc', basis: 'accrual', dataset: 'sales', fromDate: today, ...filters,
    }, 'landed_cost'));
    const report = await detail();

    expect(report.totals).toEqual({ entries: 1, total: 150000 });
    expect(report.rows).toHaveLength(2);
    expect(report.rows.find(r => r.layer === layerA.id)).toMatchObject({ amount: 100000, capitalized: 100000, catchup: 0 });
    expect(report.rows.find(r => r.layer === layerB.id)).toMatchObject({ amount: 50000, nominal: NOMINAL_CODES.LANDED_COST_CLEARING });
    expect((await detail({ supplierIds: [foreignSupId] })).rows).toEqual([]);
    expect((await detail({ nominalIds: [crypto.randomUUID()] })).rows).toEqual([]);

    const tbAfterLnd = await getTrialBalanceFromPg(appDb, orgId);

    expect(tbAfterLnd.isBalanced).toBe(true);
    expect(tbAfterLnd.rows.find((r) => r.accountCode === NOMINAL_CODES.LANDED_COST_CLEARING)?.netCreditMinor ?? 0n).toBe(0n);
    expect(tbAfterLnd.rows.find((r) => r.accountCode === NOMINAL_CODES.LC_LIABILITY)?.netCreditMinor ?? 0n).toBe(0n);

    /* 4. Credit-acquired Fixed Asset via USD Supplier Bill + pro-rata depreciation + void block */
    const assetBillDate = '2026-11-16';
    const assetBill = await createSupplierBill(appDb, {
      organizationId: orgId, supplierId: foreignSupId, billDate: assetBillDate, currencyCode: 'USD', exchangeRate: '280.00000000',
      allowOverbilling: false, lines: [],
      expenseLines: [
        {
          accountCode: NOMINAL_CODES.FIXED_ASSETS_EQUIPMENT,
          lineRole: 'fixed_asset',
          description: 'Imported Forklift',
          amountMajor: '5000.00',
          taxRatePct: 0,
          assetMeta: {
            assetCode: `FLT-${suffix}`,
            category: 'Vehicles',
            usefulLifeMonths: 70,
            depreciationMethod: 'slm',
            depreciationStartPolicy: 'pro_rata',
          },
        },
      ],
    });

    expect(assetBill.bill.assetsCreated).toBe(1);

    const [createdAsset] = await withTenantTx(appDb, orgId, (tx) =>
      tx.select().from(fixedAssets).where(eq(fixedAssets.sourceBillId, assetBill.bill.id))
    );

    expect(createdAsset?.costMinor).toBe(140_000_000n);
    expect(createdAsset?.category).toBe('Vehicles');

    /* Pro-rata Nov 16..30 = 15 of 30 days => half of 20,000 monthly = 10,000 */
    const depRes = await runMonthlyDepreciation(appDb, {
      organizationId: orgId, periodYm: '2026-11', runDate: '2026-11-30', fixedAssetId: createdAsset?.id,
    });

    expect(depRes.runs[0]?.depreciation).toBe(10000);

    await expect(
      voidSupplierBill(appDb, { organizationId: orgId, billId: assetBill.bill.id, voidDate: today, reason: 'Should block depreciated asset' })
    ).rejects.toThrow(/depreciated or disposed fixed asset/i);

    /* 5. Opening-migrated Fixed Asset from Octal with existing accumulated depreciation */
    const migrated = await registerFixedAsset(appDb, {
      organizationId: orgId, assetCode: `GEN-${suffix}`, name: '100kVA Generator', category: 'Machinery',
      acquisitionDate: '2024-07-01', costMajor: '2400000.00', openingAccumulatedDepMajor: '420000.00',
      usefulLifeMonths: 120, depreciationMethod: 'slm', depreciationStartPolicy: 'full_month', wdvRatePct: 0, capitalizeInLedger: true,
    });

    expect(migrated.asset.openingAccumulatedDep).toBe(420000);
    expect(migrated.asset.netBookValue).toBe(1980000);

    const assetsOverview = await getFixedAssetsOverview(appDb, orgId);

    expect(assetsOverview.assets.find((a) => a.assetCode === `GEN-${suffix}`)?.openingAccumulatedDep).toBe(420000);
    expect((await getTrialBalanceFromPg(appDb, orgId)).isBalanced).toBe(true);
  });
});
