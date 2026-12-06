import { eq } from 'drizzle-orm';
import {
  businessUnits,
  customers,
  inventoryCostLayers,
  organizations,
  products,
  stockLots,
  suppliers,
  withTenantTx,
  type TallymaticDb,
} from '@tallymatic/db';
import { toMinor } from '@tallymatic/shared';
import { postJournalInTx } from '../ledger/journal-writer.js';
import { createCombinedInvoice } from '../sales/combined-invoice.service.js';
import { recordTranchePayment } from '../tranches/tranche-payment.service.js';
import { bootstrapTenantOrg } from './bootstrap-tenant.js';

export const DEMO_ORG_SLUG = 'al-noor-electronics-hallroad';

export async function ensureDemoShopSeeded(
  adminDb: TallymaticDb,
  appDb: TallymaticDb,
  slug = DEMO_ORG_SLUG
): Promise<{ orgId: string }> {
  const existing = await adminDb
    .select({ id: organizations.id })
    .from(organizations)
    .where(eq(organizations.slug, slug))
    .limit(1);

  if (existing[0]) {
    return { orgId: existing[0].id };
  }

  const tenant = await bootstrapTenantOrg(adminDb, {
    name: 'Al-Noor Electronics & Parts (Hall Road)',
    slug,
    businessUnitLabel: 'Division',
  });

  const seeded = await withTenantTx(appDb, tenant.org.id, async (tx) => {
    const [uPanels, uBatteries, uAccessories] = await tx
      .insert(businessUnits)
      .values([
        { organizationId: tenant.org.id, code: 'PNL', name: 'Panels', colorHex: '#2563EB', priorityRank: 3 },
        { organizationId: tenant.org.id, code: 'BAT', name: 'Batteries', colorHex: '#0F766E', priorityRank: 2 },
        { organizationId: tenant.org.id, code: 'ACC', name: 'Accessories', colorHex: '#D97706', priorityRank: 1 },
      ])
      .returning();

    const [supShenzhen, supLahore] = await tx
      .insert(suppliers)
      .values([
        { organizationId: tenant.org.id, accountNumber: 'SUP-001', businessName: 'Shenzhen Display Distributors', defaultSupplierWarrantyDays: 90 },
        { organizationId: tenant.org.id, accountNumber: 'SUP-002', businessName: 'Lahore PowerCell Wholesale', defaultSupplierWarrantyDays: 180 },
      ])
      .returning();

    const [cBismillah, cMadina, cWalkin] = await tx
      .insert(customers)
      .values([
        {
          organizationId: tenant.org.id, accountNumber: 'CUS-1001', businessName: 'Bismillah Mobile Zone',
          phone: '+92-300-4112233', liveKhataToken: `khata-bismillah-${slug.slice(-6)}`,
        },
        {
          organizationId: tenant.org.id, accountNumber: 'CUS-1002', businessName: 'Al-Madina Repair Lab',
          phone: '+92-321-8899001', liveKhataToken: `khata-madina-${slug.slice(-6)}`,
        },
        {
          organizationId: tenant.org.id, accountNumber: 'CUS-1003', businessName: 'Cash Counter Walk-In',
          phone: '+92-333-0000000', liveKhataToken: `khata-walkin-${slug.slice(-6)}`,
        },
      ])
      .returning();

    const [pOled, pLcd, pBat, pCharger] = await tx
      .insert(products)
      .values([
        {
          organizationId: tenant.org.id, code: 'PNL-IP13-OLED', name: 'iPhone 13 OLED Panel (GX)',
          defaultBusinessUnitId: uPanels!.id, preferredSupplierId: supShenzhen!.id,
          salePriceMinor: toMinor('8000'), purchaseCostMinor: toMinor('6200'),
          warrantyCapPolicy: 'capped_by_supplier', defaultCustomerWarrantyDays: 30, defaultSupplierWarrantyDays: 90,
        },
        {
          organizationId: tenant.org.id, code: 'PNL-SAM-A54', name: 'Samsung A54 Original Service Pack',
          defaultBusinessUnitId: uPanels!.id, preferredSupplierId: supShenzhen!.id,
          salePriceMinor: toMinor('12000'), purchaseCostMinor: toMinor('9400'),
          warrantyCapPolicy: 'capped_by_supplier', defaultCustomerWarrantyDays: 30, defaultSupplierWarrantyDays: 90,
        },
        {
          organizationId: tenant.org.id, code: 'BAT-IP13-PRO', name: 'Zero-Cycle Battery Pack (iPhone 13)',
          defaultBusinessUnitId: uBatteries!.id, preferredSupplierId: supLahore!.id,
          salePriceMinor: toMinor('2500'), purchaseCostMinor: toMinor('1650'),
          warrantyCapPolicy: 'capped_by_supplier', defaultCustomerWarrantyDays: 90, defaultSupplierWarrantyDays: 180,
        },
        {
          organizationId: tenant.org.id, code: 'ACC-PD-35W', name: '35W GaN Fast Charger + Braided Cable',
          defaultBusinessUnitId: uAccessories!.id, preferredSupplierId: supLahore!.id,
          salePriceMinor: toMinor('2000'), purchaseCostMinor: toMinor('1200'),
          warrantyCapPolicy: 'none', defaultCustomerWarrantyDays: 0,
        },
      ])
      .returning();

    const lotSeeds = [
      { prod: pOled!, lotCode: 'STAMP-DEC-01', received: '2026-12-01', supUntil: '2027-03-01', shelfExp: null, qty: 10, cost: toMinor('6200') },
      { prod: pOled!, lotCode: 'STAMP-SEP-14', received: '2026-09-14', supUntil: '2026-12-12', shelfExp: null, qty: 3, cost: toMinor('6100') },
      { prod: pOled!, lotCode: 'STAMP-AUG-04', received: '2026-08-04', supUntil: '2026-11-02', shelfExp: null, qty: 2, cost: toMinor('6000') },
      { prod: pLcd!, lotCode: 'STAMP-NOV-20', received: '2026-11-20', supUntil: '2027-02-18', shelfExp: null, qty: 6, cost: toMinor('9400') },
      { prod: pBat!, lotCode: 'BAT-BATCH-2610', received: '2026-10-15', supUntil: '2027-04-13', shelfExp: '2027-10-15', qty: 18, cost: toMinor('1650') },
      { prod: pCharger!, lotCode: 'ACC-BATCH-2611', received: '2026-11-01', supUntil: null, shelfExp: null, qty: 25, cost: toMinor('1200') },
    ];

    const lotIdByCode = new Map<string, string>();
    for (const seed of lotSeeds) {
      const [lot] = await tx
        .insert(stockLots)
        .values({
          organizationId: tenant.org.id, productId: seed.prod.id, warehouseId: tenant.mainWarehouse.id,
          supplierId: seed.prod.preferredSupplierId, lotCode: seed.lotCode, receivedDate: seed.received,
          shelfExpiryDate: seed.shelfExp, supplierWarrantyUntil: seed.supUntil, sourceDocType: 'OS',
          qtyReceivedBase: String(seed.qty), qtyRemainingBase: String(seed.qty),
        })
        .returning();
      lotIdByCode.set(seed.lotCode, lot!.id);

      const totalVal = BigInt(seed.qty) * seed.cost;
      const osJe = await postJournalInTx(tx, {
        organizationId: tenant.org.id, branchId: tenant.branch.id, voucherType: 'OS', entryDate: seed.received,
        memo: `Opening stock ${seed.lotCode}`,
        lines: [
          { accountCode: '230101', debitBaseMinor: totalVal, creditBaseMinor: 0n, businessUnitId: seed.prod.defaultBusinessUnitId! },
          { accountCode: '310201', debitBaseMinor: 0n, creditBaseMinor: totalVal, businessUnitId: seed.prod.defaultBusinessUnitId! },
        ],
      });

      await tx.insert(inventoryCostLayers).values({
        organizationId: tenant.org.id, productId: seed.prod.id, warehouseId: tenant.mainWarehouse.id,
        lotId: lot!.id, layerDate: seed.received, sourceType: 'OS', sourceId: osJe.id,
        qtyInBase: String(seed.qty), qtyRemainingBase: String(seed.qty), unitCostMinor: seed.cost,
      });
    }

    return { cBismillah: cBismillah!, cMadina: cMadina!, pOled: pOled!, pLcd: pLcd!, pBat: pBat!, pCharger: pCharger!, lotIdByCode };
  });

  const inv1 = await createCombinedInvoice(appDb, {
    organizationId: tenant.org.id, branchId: tenant.branch.id, customerId: seeded.cBismillah.id,
    invoiceDate: '2026-12-03', dueDate: '2026-12-18', reference: 'COUNTER-COMBINED-01',
    lines: [
      { productId: seeded.pOled.id, lotId: seeded.lotIdByCode.get('STAMP-DEC-01'), qty: 1, unitPriceMajor: 8000, taxRatePct: 0 },
      { productId: seeded.pBat.id, qty: 2, unitPriceMajor: 2500, taxRatePct: 0 },
      { productId: seeded.pCharger.id, qty: 1, unitPriceMajor: 2000, taxRatePct: 0 },
    ],
  });

  await recordTranchePayment(appDb, {
    organizationId: tenant.org.id, branchId: tenant.branch.id, customerId: seeded.cBismillah.id,
    invoiceId: inv1.invoice.id, paymentDate: '2026-12-04', amountMajor: 5000, whtMajor: 0,
    paymentMode: 'cash', bankAccountCode: '230901', allocationMode: 'pro_rata',
    notes: 'First installment paid at shop counter',
  });

  await createCombinedInvoice(appDb, {
    organizationId: tenant.org.id, branchId: tenant.branch.id, customerId: seeded.cMadina.id,
    invoiceDate: '2026-12-05', dueDate: '2026-12-20', reference: 'LAB-ORDER-09',
    lines: [{ productId: seeded.pLcd.id, qty: 1, unitPriceMajor: 12000, taxRatePct: 0 }],
  });

  return { orgId: tenant.org.id };
}
