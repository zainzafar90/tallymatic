import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm';
import {
  accounts, businessUnits, categories, customers, inventoryCostLayers,
  products, suppliers, uoms, warehouses, withTenantTx, type TezAccountDb,
} from '@tezaccount/db';
import { buildOrderedCategoryTree } from '@tezaccount/shared';
import { buildAllowlistedOrder, type SortDirection } from '../../infra/list-sort.helper.js';
import { buildSearchTextTokenSql } from '../../infra/pagination.helper.js';
import { canActorViewPublicKhata } from '../../infra/tenant-context.js';
import { isCostHiddenForActorTx } from '../pdf/pdf-access.helper.js';
import { computeSubtreeProductCounts, resolveCategorySubtreeIdsTx } from './category-tree.helper.js';
import {
  assertMastersReadAccess,
  canReadBanks,
  canReadCustomers,
  canReadProducts,
  canReadSuppliers,
  canReadUnits,
  type MastersActorContext,
} from './masters-access.helper.js';
import {
  buildStockFilterSql,
  serializeBusinessUnit,
  serializeCustomer,
  serializeProduct,
  serializeSupplier,
} from './masters-serializers.helper.js';

export { serializeBusinessUnit, serializeCustomer, serializeProduct, serializeSupplier };

export interface MastersOverviewOptions {
  limit?: number;
  offset?: number;
  q?: string;
  stockFilter?: 'all' | 'in_stock' | 'low_stock' | 'out_of_stock' | 'oversold';
  recordStatus?: 'active' | 'inactive' | 'all';
  categoryId?: string;
  businessUnitId?: string;
  entity?: 'customers' | 'suppliers' | 'products';
  sortBy?: string;
  sortDir?: SortDirection;
}

export async function getMastersOverview(
  db: TezAccountDb,
  organizationId: string,
  actor?: MastersActorContext,
  opts?: MastersOverviewOptions
) {
  const limit = opts?.limit !== undefined ? Math.min(Math.max(opts.limit, 1), 500) : undefined;
  const offset = Math.max(opts?.offset ?? 0, 0);
  const q = (opts?.q ?? '').trim();
  const targetEntity = opts?.entity;

  assertMastersReadAccess(actor, targetEntity);

  const allowCustomers = canReadCustomers(actor);
  const allowSuppliers = canReadSuppliers(actor);
  const allowProducts = canReadProducts(actor);
  const allowUnits = canReadUnits(actor);
  const allowBanks = canReadBanks(actor);
  const loadCustomers = allowCustomers && (!targetEntity || targetEntity === 'customers');
  const loadSuppliers = allowSuppliers && (!targetEntity || targetEntity === 'suppliers');
  const loadProducts = allowProducts && (!targetEntity || targetEntity === 'products');

  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const hideCost = actor
        ? await isCostHiddenForActorTx(tx, organizationId, actor.actorId, actor.actorRole, actor.permissions, actor.hideCostAndMargin)
        : false;
      const tokenSql = buildSearchTextTokenSql(q);
      const stockSql = buildStockFilterSql(organizationId, opts?.stockFilter);
      const filterStatus = opts?.recordStatus === 'active' || opts?.recordStatus === 'inactive' ? opts.recordStatus : undefined;
      const custClauses = [eq(customers.organizationId, organizationId)];
      const supClauses = [eq(suppliers.organizationId, organizationId)];
      const prodClauses = [eq(products.organizationId, organizationId)];

      if (tokenSql) {
        custClauses.push(tokenSql);
        supClauses.push(tokenSql);
        prodClauses.push(tokenSql);
      }

      if (filterStatus) {
        custClauses.push(eq(customers.status, filterStatus));
        supClauses.push(eq(suppliers.status, filterStatus));
        prodClauses.push(eq(products.status, filterStatus));
      }

      if (stockSql) {
        prodClauses.push(stockSql);
      }

      if (opts?.categoryId) {
        const subtreeIds = await resolveCategorySubtreeIdsTx(tx, organizationId, [opts.categoryId]);

        prodClauses.push(inArray(products.categoryId, subtreeIds));
      }

      if (opts?.businessUnitId) {
        prodClauses.push(eq(products.defaultBusinessUnitId, opts.businessUnitId));
      }

      const custWhere = and(...custClauses);
      const supWhere = and(...supClauses);
      const prodWhere = and(...prodClauses);
      const stockSortSql = sql`(SELECT COALESCE(SUM(icl.qty_remaining_base), 0) FROM inventory_cost_layers icl INNER JOIN warehouses w ON w.id = icl.warehouse_id WHERE icl.organization_id = ${organizationId} AND icl.product_id = ${products.id} AND icl.qty_remaining_base > 0 AND w.warehouse_type <> 'quarantine_claim')`;
      const custOrder = buildAllowlistedOrder({
        map: { code: customers.accountNumber, name: customers.businessName, creditLimit: customers.creditLimitMinor, status: customers.status, createdAt: customers.createdAt },
        sortBy: targetEntity === 'customers' ? opts?.sortBy : undefined, sortDir: opts?.sortDir,
        fallback: [asc(customers.businessName), asc(customers.id)], tieBreaker: customers.id,
      });
      const supOrder = buildAllowlistedOrder({
        map: { code: suppliers.accountNumber, name: suppliers.businessName, status: suppliers.status, createdAt: suppliers.createdAt },
        sortBy: targetEntity === 'suppliers' ? opts?.sortBy : undefined, sortDir: opts?.sortDir,
        fallback: [asc(suppliers.businessName), asc(suppliers.id)], tieBreaker: suppliers.id,
      });
      const prodOrder = buildAllowlistedOrder({
        map: {
          code: products.code, name: products.name, salePrice: products.salePriceMinor,
          stockOnHand: stockSortSql, status: products.status, createdAt: products.createdAt,
          ...(hideCost ? {} : { purchaseCost: products.purchaseCostMinor }),
        },
        sortBy: !targetEntity || targetEntity === 'products' ? opts?.sortBy : undefined, sortDir: opts?.sortDir,
        fallback: [asc(products.name), asc(products.id)], tieBreaker: products.id,
      });
      const custQ = tx.select().from(customers).where(custWhere).orderBy(...custOrder);
      const supQ = tx.select().from(suppliers).where(supWhere).orderBy(...supOrder);
      const prodQ = tx.select().from(products).where(prodWhere).orderBy(...prodOrder);
      const pagedCustQ = limit !== undefined ? custQ.limit(limit).offset(offset) : custQ;
      const pagedSupQ = limit !== undefined ? supQ.limit(limit).offset(offset) : supQ;
      const pagedProdQ = limit !== undefined ? prodQ.limit(limit).offset(offset) : prodQ;

      const [customerRows, supplierRows, productRows, unitRows, accountRows, uomRows, categoryRows, catCountRows, [prodCnt], [custCnt], [supCnt]] = await Promise.all([
        loadCustomers ? pagedCustQ : Promise.resolve([]),
        loadSuppliers ? pagedSupQ : Promise.resolve([]),
        loadProducts ? pagedProdQ : Promise.resolve([]),
        allowUnits ? tx.select().from(businessUnits).where(eq(businessUnits.organizationId, organizationId)).orderBy(asc(businessUnits.priorityRank), asc(businessUnits.name)) : Promise.resolve([]),
        allowBanks ? tx.select().from(accounts).where(eq(accounts.organizationId, organizationId)).orderBy(asc(accounts.code)) : Promise.resolve([]),
        allowProducts ? tx.select().from(uoms).where(eq(uoms.organizationId, organizationId)).orderBy(asc(uoms.code)) : Promise.resolve([]),
        allowProducts ? tx.select().from(categories).where(eq(categories.organizationId, organizationId)).orderBy(asc(categories.name)) : Promise.resolve([]),
        allowProducts
          ? tx
              .select({ categoryId: products.categoryId, cnt: sql<number>`COUNT(*)::int` })
              .from(products)
              .where(and(eq(products.organizationId, organizationId), sql`${products.categoryId} IS NOT NULL`))
              .groupBy(products.categoryId)
          : Promise.resolve([]),
        loadProducts && limit !== undefined ? tx.select({ cnt: sql<number>`COUNT(*)::int` }).from(products).where(prodWhere) : Promise.resolve([]),
        loadCustomers && limit !== undefined ? tx.select({ cnt: sql<number>`COUNT(*)::int` }).from(customers).where(custWhere) : Promise.resolve([]),
        loadSuppliers && limit !== undefined ? tx.select({ cnt: sql<number>`COUNT(*)::int` }).from(suppliers).where(supWhere) : Promise.resolve([]),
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
      const countByCat = new Map<string, number>();

      for (const row of catCountRows) {
        if (row.categoryId) {
          countByCat.set(row.categoryId, row.cnt);
        }
      }

      const subtreeCountByCat = computeSubtreeProductCounts(categoryRows, countByCat);
      const orderedCategories = buildOrderedCategoryTree(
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
      const hideTokens = !canActorViewPublicKhata(actor);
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
        categories: orderedCategories,
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}
