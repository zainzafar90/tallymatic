import {
  type businessUnits,
  type categories,
  type customers,
  type products,
  type suppliers,
} from '@tezaccount/db';
import { buildOrderedCategoryTree, minorToNumber } from '@tezaccount/shared';
import { computeSubtreeProductCounts } from './category-tree.helper.js';

export function serializeCustomer(
  row: typeof customers.$inferSelect,
  hidePortalToken = false,
  priceListId: string | null = null
) {
  return {
    id: row.id,
    accountNumber: row.accountNumber,
    customFields: row.customFields,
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
    liveKhataToken: !hidePortalToken && row.portalEnabled && row.status === 'active' ? row.liveKhataToken : null,
    linkedSupplierId: row.linkedSupplierId,
    priceListId,
    status: row.status,
  };
}

export function serializeSupplier(row: typeof suppliers.$inferSelect) {
  return {
    id: row.id,
    accountNumber: row.accountNumber,
    customFields: row.customFields,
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
    customFields: row.customFields,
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
    id: row.id, code: row.code, name: row.name, colorHex: row.colorHex,
    priorityRank: row.priorityRank, defaultCashAccountId: row.defaultCashAccountId,
    isDefault: row.isDefault, status: row.status,
  };
}

export function buildMastersCategoryTree(
  categoryRows: Array<typeof categories.$inferSelect>,
  catCountRows: Array<{ categoryId: string | null; cnt: number }>
) {
  const countByCat = new Map<string, number>();

  for (const row of catCountRows) {
    if (row.categoryId) {
      countByCat.set(row.categoryId, row.cnt);
    }
  }

  const subtreeCountByCat = computeSubtreeProductCounts(categoryRows, countByCat);

  return buildOrderedCategoryTree(
    categoryRows.map((cat) => ({
      id: cat.id,
      name: cat.name,
      parentId: cat.parentId,
      path: cat.path,
      depth: cat.depth,
      status: cat.status,
      productCount: countByCat.get(cat.id) ?? 0,
      subtreeProductCount: subtreeCountByCat.get(cat.id) ?? 0,
    }))
  );
}
