import { randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { addDaysIso } from '@tezaccount/accounting-core';
import {
  businessUnits,
  customers,
  inventoryCostLayers,
  organizations,
  products,
  stockLots,
  suppliers,
  withTenantTx,
  type TezAccountDb,
} from '@tezaccount/db';
import { toMinor } from '@tezaccount/shared';
import { DomainError } from '../../infra/errors.js';
import { todayIsoDate } from '../../infra/tenant-context.js';
import { postJournalInTx } from '../ledger/journal-writer.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';
import { createCombinedInvoice } from '../sales/combined-invoice.service.js';
import { recordTranchePayment } from '../tranches/tranche-payment.service.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from './bootstrap-tenant.js';
import { seedDemoShopSubscription } from './seed-demo-subscription.helper.js';

export const DEMO_ORG_SLUG = 'al-noor-electronics-hallroad';

export async function ensureDemoShopSeeded(
  adminDb: TezAccountDb,
  appDb: TezAccountDb,
  slug = DEMO_ORG_SLUG
): Promise<{ orgId: string; ownerUserId: string }> {
  const ownerEmail = `owner+${slug}@tezaccount.local`;
  const existing = await adminDb
    .select({ id: organizations.id })
    .from(organizations)
    .where(eq(organizations.slug, slug))
    .limit(1);

  if (existing[0]) {
    const ownerUserId = await ensureOrgOwnerUser(adminDb, existing[0].id, ownerEmail);

    await seedDemoShopSubscription(adminDb, existing[0].id);

    return { orgId: existing[0].id, ownerUserId };
  }

  const today = todayIsoDate();
  const tenant = await bootstrapTenantOrg(adminDb, {
    name: 'Al-Noor Electronics & Parts (Hall Road)', slug, businessUnitLabel: 'Division',
  });

  await adminDb.update(organizations).set({
    legalName: 'Al-Noor Electronics & Mobile Parts', ntn: '4123456-7',
    phone: '+92-300-4112233', address: 'Shop 14, Hall Road Electronics Market, Lahore',
  }).where(eq(organizations.id, tenant.org.id));

  const seeded = await withTenantTx(appDb, tenant.org.id, async (tx) => {
    await postJournalInTx(tx, {
      organizationId: tenant.org.id, branchId: tenant.branch.id, voucherType: 'JN',
      entryDate: addDaysIso(today, -30), memo: 'Opening owner capital & shop float',
      lines: [
        { accountCode: NOMINAL_CODES.CASH_ON_HAND, debitBaseMinor: toMinor('250000'), creditBaseMinor: 0n },
        { accountCode: NOMINAL_CODES.CURRENT_BANK, debitBaseMinor: toMinor('500000'), creditBaseMinor: 0n },
        { accountCode: NOMINAL_CODES.OWNER_CAPITAL, debitBaseMinor: 0n, creditBaseMinor: toMinor('750000') },
      ],
    });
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

    const [cBismillah, cMadina] = await tx
      .insert(customers)
      .values([
        {
          organizationId: tenant.org.id, accountNumber: 'CUS-1001', businessName: 'Bismillah Mobile Zone',
          phone: '+92-300-4112233', portalEnabled: true, liveKhataToken: randomBytes(16).toString('hex'),
        },
        {
          organizationId: tenant.org.id, accountNumber: 'CUS-1002', businessName: 'Al-Madina Repair Lab',
          phone: '+92-321-8899001', portalEnabled: true, liveKhataToken: randomBytes(16).toString('hex'),
        },
        {
          organizationId: tenant.org.id, accountNumber: 'CUS-1003', businessName: 'Cash Counter Walk-In',
          phone: '+92-333-0000000', portalEnabled: true, liveKhataToken: randomBytes(16).toString('hex'),
        },
      ])
      .returning();

    if (!uPanels || !uBatteries || !uAccessories || !supShenzhen || !supLahore || !cBismillah || !cMadina) {
      throw new DomainError('Demo shop bootstrap seed failed', 500, 'DEMO_SEED_FAILED');
    }

    const [pOled, pLcd, pBat, pCharger] = await tx
      .insert(products)
      .values([
        {
          organizationId: tenant.org.id, code: 'PNL-IP13-OLED', name: 'iPhone 13 OLED Panel (GX)',
          defaultBusinessUnitId: uPanels.id, preferredSupplierId: supShenzhen.id,
          salePriceMinor: toMinor('8000'), purchaseCostMinor: toMinor('6200'),
          warrantyCapPolicy: 'capped_by_supplier', defaultCustomerWarrantyDays: 30, defaultSupplierWarrantyDays: 90,
        },
        {
          organizationId: tenant.org.id, code: 'PNL-SAM-A54', name: 'Samsung A54 Original Service Pack',
          defaultBusinessUnitId: uPanels.id, preferredSupplierId: supShenzhen.id,
          salePriceMinor: toMinor('12000'), purchaseCostMinor: toMinor('9400'),
          warrantyCapPolicy: 'capped_by_supplier', defaultCustomerWarrantyDays: 30, defaultSupplierWarrantyDays: 90,
        },
        {
          organizationId: tenant.org.id, code: 'BAT-IP13-PRO', name: 'Zero-Cycle Battery Pack (iPhone 13)',
          defaultBusinessUnitId: uBatteries.id, preferredSupplierId: supLahore.id,
          salePriceMinor: toMinor('2500'), purchaseCostMinor: toMinor('1650'),
          warrantyCapPolicy: 'capped_by_supplier', defaultCustomerWarrantyDays: 90, defaultSupplierWarrantyDays: 180,
        },
        {
          organizationId: tenant.org.id, code: 'ACC-PD-35W', name: '35W GaN Fast Charger + Braided Cable',
          defaultBusinessUnitId: uAccessories.id, preferredSupplierId: supLahore.id,
          salePriceMinor: toMinor('2000'), purchaseCostMinor: toMinor('1200'),
          warrantyCapPolicy: 'none', defaultCustomerWarrantyDays: 0,
        },
      ])
      .returning();

    if (!pOled || !pLcd || !pBat || !pCharger) {
      throw new DomainError('Demo product seed failed', 500, 'DEMO_SEED_FAILED');
    }

    const lotSeeds = [
      { prod: pOled, lotCode: 'STAMP-DEC-01', received: addDaysIso(today, -5), supUntil: addDaysIso(today, 85), shelfExp: null, qty: 10, cost: toMinor('6200') },
      { prod: pOled, lotCode: 'STAMP-SEP-14', received: addDaysIso(today, -83), supUntil: addDaysIso(today, 6), shelfExp: null, qty: 3, cost: toMinor('6100') },
      { prod: pOled, lotCode: 'STAMP-AUG-04', received: addDaysIso(today, -124), supUntil: addDaysIso(today, -34), shelfExp: null, qty: 2, cost: toMinor('6000') },
      { prod: pLcd, lotCode: 'STAMP-NOV-20', received: addDaysIso(today, -16), supUntil: addDaysIso(today, 74), shelfExp: null, qty: 6, cost: toMinor('9400') },
      { prod: pBat, lotCode: 'BAT-BATCH-2610', received: addDaysIso(today, -52), supUntil: addDaysIso(today, 128), shelfExp: addDaysIso(today, 313), qty: 18, cost: toMinor('1650') },
      { prod: pCharger, lotCode: 'ACC-BATCH-2611', received: addDaysIso(today, -35), supUntil: null, shelfExp: null, qty: 25, cost: toMinor('1200') },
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

      if (!lot || !seed.prod.defaultBusinessUnitId) {
        continue;
      }

      lotIdByCode.set(seed.lotCode, lot.id);

      const totalVal = BigInt(seed.qty) * seed.cost;
      const osJe = await postJournalInTx(tx, {
        organizationId: tenant.org.id, branchId: tenant.branch.id, voucherType: 'OS', entryDate: seed.received,
        memo: `Opening stock ${seed.lotCode}`,
        lines: [
          { accountCode: NOMINAL_CODES.STOCK, debitBaseMinor: totalVal, creditBaseMinor: 0n, businessUnitId: seed.prod.defaultBusinessUnitId },
          { accountCode: NOMINAL_CODES.GENERAL_RESERVES, debitBaseMinor: 0n, creditBaseMinor: totalVal, businessUnitId: seed.prod.defaultBusinessUnitId },
        ],
      });

      await tx.insert(inventoryCostLayers).values({
        organizationId: tenant.org.id, productId: seed.prod.id, warehouseId: tenant.mainWarehouse.id,
        lotId: lot.id, layerDate: seed.received, sourceType: 'OS', sourceId: osJe.id,
        qtyInBase: String(seed.qty), qtyRemainingBase: String(seed.qty), unitCostMinor: seed.cost,
        remainingCostMinor: totalVal,
      });
    }

    return { cBismillah, cMadina, pOled, pLcd, pBat, pCharger, lotIdByCode };
  });

  const inv1 = await createCombinedInvoice(appDb, {
    organizationId: tenant.org.id, branchId: tenant.branch.id, customerId: seeded.cBismillah.id,
    invoiceDate: addDaysIso(today, -3), dueDate: addDaysIso(today, 12), reference: 'COUNTER-COMBINED-01',
    lines: [
      { productId: seeded.pOled.id, lotId: seeded.lotIdByCode.get('STAMP-DEC-01'), qty: 1, unitPriceMajor: 8000, taxRatePct: 0 },
      { productId: seeded.pBat.id, qty: 2, unitPriceMajor: 2500, taxRatePct: 0 },
      { productId: seeded.pCharger.id, qty: 1, unitPriceMajor: 2000, taxRatePct: 0 },
    ],
  });

  await recordTranchePayment(appDb, {
    organizationId: tenant.org.id, branchId: tenant.branch.id, customerId: seeded.cBismillah.id,
    invoiceId: inv1.invoice.id, paymentDate: addDaysIso(today, -2), amountMajor: 5000, whtMajor: 0,
    paymentMode: 'cash', bankAccountCode: NOMINAL_CODES.CASH_ON_HAND, allocationMode: 'pro_rata',
    notes: 'First installment paid at shop counter',
  });

  await createCombinedInvoice(appDb, {
    organizationId: tenant.org.id, branchId: tenant.branch.id, customerId: seeded.cMadina.id,
    invoiceDate: addDaysIso(today, -1), dueDate: addDaysIso(today, 14), reference: 'LAB-ORDER-09',
    lines: [{ productId: seeded.pLcd.id, qty: 1, unitPriceMajor: 12000, taxRatePct: 0 }],
  });

  const ownerUserId = await ensureOrgOwnerUser(adminDb, tenant.org.id, ownerEmail);

  await seedDemoShopSubscription(adminDb, tenant.org.id);

  return { orgId: tenant.org.id, ownerUserId };
}
