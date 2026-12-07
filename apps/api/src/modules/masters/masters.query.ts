import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm';
import {
  accounts, businessUnits, categories, customers, inventoryCostLayers,
  products, suppliers, uoms, warehouses, withTenantTx, type TallymaticDb,
} from '@tallymatic/db';
import { minorToNumber } from '@tallymatic/shared';
import { buildSearchTextTokenSql } from '../../infra/pagination.helper.js';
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
    id: row.id, code: row.code, name: row.name, colorHex: row.colorHex,
    priorityRank: row.priorityRank, defaultCashAccountId: row.defaultCashAccountId,
    isDefault: row.isDefault, status: row.status,
  };
}

function buildStockFilterSql(
  organizationId: string,
  stockFilter?: 'all' | 'in_stock' | 'low_stock' | 'out_of_stock' | 'oversold'
) {
  if (!stockFilter || stockFilter === 'all') {
    return undefined;
  }

  const qtyExpr = sql`COALESCE((
    SELECT SUM(icl.qty_remaining_base)
    FROM inventory_cost_layers icl
    INNER JOIN warehouses w ON w.id = icl.warehouse_id
    WHERE icl.organization_id = ${organizationId}
      AND icl.product_id = ${products.id}
      AND icl.qty_remaining_base > 0
      AND w.warehouse_type <> 'quarantine_claim'
  ), 0)`;

  if (stockFilter === 'oversold') {
    return and(eq(products.productType, 'stock'), sql`${qtyExpr} < 0`);
  }

  if (stockFilter === 'out_of_stock') {
    return and(eq(products.productType, 'stock'), sql`${qtyExpr} = 0`);
  }

  if (stockFilter === 'low_stock') {
    return and(eq(products.productType, 'stock'), sql`${qtyExpr} > 0 AND ${qtyExpr} <= COALESCE(${products.lowStockThreshold}, 0)`);
  }

  return and(eq(products.productType, 'stock'), sql`${qtyExpr} > COALESCE(${products.lowStockThreshold}, 0)`);
}

export async function getMastersOverview(
  db: TallymaticDb,
  organizationId: string,
  actor?: { actorId?: string; actorRole: ActorRole; hideCostAndMargin?: boolean; permissions?: Record<string, string[]> },
  opts?: { limit?: number; offset?: number; q?: string; stockFilter?: 'all' | 'in_stock' | 'low_stock' | 'out_of_stock' | 'oversold' }
) {
  const limit = opts?.limit !== undefined ? Math.min(Math.max(opts.limit, 1), 500) : undefined;
  const offset = Math.max(opts?.offset ?? 0, 0);
  const q = (opts?.q ?? '').trim();

  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const tokenSql = buildSearchTextTokenSql(q);
      const stockSql = buildStockFilterSql(organizationId, opts?.stockFilter);
      const custWhere = tokenSql ? and(eq(customers.organizationId, organizationId), tokenSql) : eq(customers.organizationId, organizationId);
      const supWhere = tokenSql ? and(eq(suppliers.organizationId, organizationId), tokenSql) : eq(suppliers.organizationId, organizationId);
      const prodClauses = [eq(products.organizationId, organizationId)];

      if (tokenSql) {
        prodClauses.push(tokenSql);
      }

      if (stockSql) {
        prodClauses.push(stockSql);
      }

      const prodWhere = and(...prodClauses);
      const custQ = tx.select().from(customers).where(custWhere).orderBy(asc(customers.businessName), asc(customers.id));
      const supQ = tx.select().from(suppliers).where(supWhere).orderBy(asc(suppliers.businessName), asc(suppliers.id));
      const prodQ = tx.select().from(products).where(prodWhere).orderBy(asc(products.name), asc(products.id));

      const [customerRows, supplierRows, productRows, unitRows, accountRows, uomRows, categoryRows, hideCost, [prodCnt], [custCnt], [supCnt]] = await Promise.all([
        limit !== undefined ? custQ.limit(limit).offset(offset) : custQ,
        limit !== undefined ? supQ.limit(limit).offset(offset) : supQ,
        limit !== undefined ? prodQ.limit(limit).offset(offset) : prodQ,
        tx.select().from(businessUnits).where(eq(businessUnits.organizationId, organizationId)).orderBy(asc(businessUnits.priorityRank), asc(businessUnits.name)),
        tx.select().from(accounts).where(eq(accounts.organizationId, organizationId)).orderBy(asc(accounts.code)),
        tx.select().from(uoms).where(eq(uoms.organizationId, organizationId)).orderBy(asc(uoms.code)),
        tx.select().from(categories).where(eq(categories.organizationId, organizationId)).orderBy(asc(categories.name)),
        actor ? isCostHiddenForActorTx(tx, organizationId, actor.actorId, actor.actorRole, actor.permissions, actor.hideCostAndMargin) : Promise.resolve(false),
        limit !== undefined ? tx.select({ cnt: sql<number>`COUNT(*)::int` }).from(products).where(prodWhere) : Promise.resolve([]),
        limit !== undefined ? tx.select({ cnt: sql<number>`COUNT(*)::int` }).from(customers).where(custWhere) : Promise.resolve([]),
        limit !== undefined ? tx.select({ cnt: sql<number>`COUNT(*)::int` }).from(suppliers).where(supWhere) : Promise.resolve([]),
      ]);

      const pageProdIds = productRows.map((p) => p.id);
      const stockAggRows = pageProdIds.length > 0
        ? await tx
            .select({ productId: inventoryCostLayers.productId, qty: sql<string>`COALESCE(SUM(${inventoryCostLayers.qtyRemainingBase}), 0)` })
            .from(inventoryCostLayers)
            .innerJoin(warehouses, eq(warehouses.id, inventoryCostLayers.warehouseId))
            .where(
              and(
                eq(inventoryCostLayers.organizationId, organizationId),
                sql`${inventoryCostLayers.qtyRemainingBase} > 0`,
                ne(warehouses.warehouseType, 'quarantine_claim'),
                limit !== undefined ? inArray(inventoryCostLayers.productId, pageProdIds) : sql`true`
              )
            )
            .groupBy(inventoryCostLayers.productId)
        : [];

      const stockByProduct = new Map(stockAggRows.map((row) => [row.productId, Number(row.qty)]));
      const hideTokens = actor?.actorRole === 'viewer';
      const bankAccounts = accountRows
        .filter((acct) => acct.isBankOrCash && acct.status === 'active')
        .map((acct) => ({ id: acct.id, code: acct.code, name: acct.name, allowPaymentReceipt: acct.allowPaymentReceipt }));

      return {
        totals: {
          products: prodCnt?.cnt ?? productRows.length,
          customers: custCnt?.cnt ?? customerRows.length,
          suppliers: supCnt?.cnt ?? supplierRows.length,
        },
        customers: customerRows.map((c) => serializeCustomer(c, hideTokens)),
        suppliers: supplierRows.map(serializeSupplier),
        products: productRows.map((p) => serializeProduct(p, stockByProduct.get(p.id) ?? 0, hideCost)),
        businessUnits: unitRows.map(serializeBusinessUnit),
        bankAccounts,
        uoms: uomRows.map((uom) => ({ id: uom.id, code: uom.code, name: uom.name })),
        categories: categoryRows.map((cat) => ({ id: cat.id, name: cat.name, status: cat.status })),
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}
