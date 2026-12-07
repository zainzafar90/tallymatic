import { and, asc, eq, ne, sql } from 'drizzle-orm';
import {
  accounts,
  businessUnits,
  categories,
  customers,
  inventoryCostLayers,
  products,
  suppliers,
  uoms,
  warehouses,
  withTenantTx,
  type TallymaticDb,
} from '@tallymatic/db';
import { minorToNumber } from '@tallymatic/shared';
import type { ActorRole } from '../../infra/tenant-context.js';
import { isCostHiddenForActorTx } from '../pdf/pdf-access.helper.js';

export function serializeCustomer(row: typeof customers.$inferSelect, hidePortalToken = false) {
  return {
    id: row.id,
    accountNumber: row.accountNumber,
    businessName: row.businessName,
    contactName: row.contactName,
    email: row.email,
    phone: row.phone,
    mobile: row.mobile,
    billingAddress: row.billingAddress,
    termDays: row.termDays,
    creditLimitMinor: row.creditLimitMinor.toString(),
    creditLimit: minorToNumber(row.creditLimitMinor),
    defaultDiscountPct: row.defaultDiscountBps / 100,
    ntn: row.ntn,
    stn: row.stn,
    cnic: row.cnic,
    isTaxFiler: row.isTaxFiler,
    portalEnabled: row.portalEnabled,
    liveKhataToken: hidePortalToken ? null : row.liveKhataToken,
    linkedSupplierId: row.linkedSupplierId,
    status: row.status,
  };
}

export function serializeSupplier(row: typeof suppliers.$inferSelect) {
  return {
    id: row.id,
    accountNumber: row.accountNumber,
    businessName: row.businessName,
    contactName: row.contactName,
    email: row.email,
    phone: row.phone,
    mobile: row.mobile,
    billingAddress: row.billingAddress,
    termDays: row.termDays,
    defaultWhtRateCode: row.defaultWhtRateCode,
    defaultSupplierWarrantyDays: row.defaultSupplierWarrantyDays,
    ntn: row.ntn,
    stn: row.stn,
    isTaxFiler: row.isTaxFiler,
    linkedCustomerId: row.linkedCustomerId,
    status: row.status,
  };
}

export function serializeProduct(row: typeof products.$inferSelect, stockOnHand = 0, hideCost = false) {
  return {
    id: row.id,
    code: row.code,
    sku: row.sku,
    barcode: row.barcode,
    hsCode: row.hsCode,
    name: row.name,
    productType: row.productType,
    categoryId: row.categoryId,
    defaultBusinessUnitId: row.defaultBusinessUnitId,
    baseUomId: row.baseUomId,
    salePriceMinor: row.salePriceMinor.toString(),
    salePrice: minorToNumber(row.salePriceMinor),
    purchaseCostMinor: hideCost ? '0' : row.purchaseCostMinor.toString(),
    purchaseCost: hideCost ? 0 : minorToNumber(row.purchaseCostMinor),
    lowStockThreshold: row.lowStockThreshold,
    stockOnHand,
    preferredSupplierId: row.preferredSupplierId,
    trackLots: row.trackLots,
    trackSerials: row.trackSerials,
    trackShelfExpiry: row.trackShelfExpiry,
    defaultShelfLifeDays: row.defaultShelfLifeDays,
    defaultSupplierWarrantyDays: row.defaultSupplierWarrantyDays,
    defaultCustomerWarrantyDays: row.defaultCustomerWarrantyDays,
    warrantyCapPolicy: row.warrantyCapPolicy,
    supplierWarrantyBufferDays: row.supplierWarrantyBufferDays,
    status: row.status,
  };
}

export function serializeBusinessUnit(row: typeof businessUnits.$inferSelect) {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    colorHex: row.colorHex,
    priorityRank: row.priorityRank,
    defaultCashAccountId: row.defaultCashAccountId,
    isDefault: row.isDefault,
    status: row.status,
  };
}

export async function getMastersOverview(
  db: TallymaticDb,
  organizationId: string,
  actor?: { actorId?: string; actorRole: ActorRole; hideCostAndMargin?: boolean; permissions?: Record<string, string[]> }
) {
  return withTenantTx(db, organizationId, async (tx) => {
    const [customerRows, supplierRows, productRows, unitRows, accountRows, uomRows, categoryRows, stockAggRows, hideCost] = await Promise.all([
      tx
        .select()
        .from(customers)
        .where(eq(customers.organizationId, organizationId))
        .orderBy(asc(customers.businessName)),
      tx
        .select()
        .from(suppliers)
        .where(eq(suppliers.organizationId, organizationId))
        .orderBy(asc(suppliers.businessName)),
      tx
        .select()
        .from(products)
        .where(eq(products.organizationId, organizationId))
        .orderBy(asc(products.name)),
      tx
        .select()
        .from(businessUnits)
        .where(eq(businessUnits.organizationId, organizationId))
        .orderBy(asc(businessUnits.priorityRank), asc(businessUnits.name)),
      tx
        .select()
        .from(accounts)
        .where(eq(accounts.organizationId, organizationId))
        .orderBy(asc(accounts.code)),
      tx.select().from(uoms).where(eq(uoms.organizationId, organizationId)).orderBy(asc(uoms.code)),
      tx.select().from(categories).where(eq(categories.organizationId, organizationId)).orderBy(asc(categories.name)),
      tx
        .select({
          productId: inventoryCostLayers.productId,
          qty: sql<string>`COALESCE(SUM(${inventoryCostLayers.qtyRemainingBase}), 0)`,
        })
        .from(inventoryCostLayers)
        .innerJoin(warehouses, eq(warehouses.id, inventoryCostLayers.warehouseId))
        .where(
          and(
            eq(inventoryCostLayers.organizationId, organizationId),
            ne(warehouses.warehouseType, 'quarantine_claim')
          )
        )
        .groupBy(inventoryCostLayers.productId),
      actor
        ? isCostHiddenForActorTx(tx, organizationId, actor.actorId, actor.actorRole, actor.permissions, actor.hideCostAndMargin)
        : Promise.resolve(false),
    ]);

    const stockByProduct = new Map(stockAggRows.map((row) => [row.productId, Number(row.qty)]));
    const hideTokens = actor?.actorRole === 'viewer';

    const bankAccounts = accountRows
      .filter((acct) => acct.isBankOrCash && acct.status === 'active')
      .map((acct) => ({
        id: acct.id,
        code: acct.code,
        name: acct.name,
        allowPaymentReceipt: acct.allowPaymentReceipt,
      }));

    return {
      customers: customerRows.map((c) => serializeCustomer(c, hideTokens)),
      suppliers: supplierRows.map(serializeSupplier),
      products: productRows.map((p) => serializeProduct(p, stockByProduct.get(p.id) ?? 0, hideCost)),
      businessUnits: unitRows.map(serializeBusinessUnit),
      bankAccounts,
      uoms: uomRows.map((uom) => ({ id: uom.id, code: uom.code, name: uom.name })),
      categories: categoryRows.map((cat) => ({ id: cat.id, name: cat.name, status: cat.status })),
    };
  });
}
