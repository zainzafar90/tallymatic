import { and, asc, count, eq, gt, inArray, ne, sql, type SQL } from 'drizzle-orm';
import { categories, inventoryCostLayers, products, warehouses, type TezAccountTx } from '@tezaccount/db';
import { listAmountRange } from '../../infra/list-range.helper.js';
import { buildAllowlistedOrder } from '../../infra/list-sort.helper.js';
import { buildSearchTextTokenSql } from '../../infra/pagination.helper.js';
import { resolveCategorySubtreeIdsTx } from './category-tree.helper.js';
import type { MastersOverviewOptions } from './masters.query.js';
import { serializeProduct } from './masters-serializers.helper.js';

function stockBand(quantity: SQL, filter: MastersOverviewOptions['stockFilter']) {
  if (!filter || filter === 'all') {
    return undefined;
  }

  const threshold = sql`COALESCE(${products.lowStockThreshold}, 0)`;
  const bands = {
    in_stock: sql`${quantity} > ${threshold}`,
    low_stock: sql`${quantity} > 0 AND ${quantity} <= ${threshold}`,
    out_of_stock: sql`${quantity} = 0`,
    oversold: sql`${quantity} < 0`,
  };

  return and(eq(products.productType, 'stock'), bands[filter]);
}

function stockByProduct(tx: TezAccountTx, organizationId: string, ids?: string[]) {
  return tx.select({
    productId: inventoryCostLayers.productId,
    qty: sql<string>`SUM(${inventoryCostLayers.qtyRemainingBase})`.as('on_hand'),
  }).from(inventoryCostLayers)
    .innerJoin(warehouses, eq(warehouses.id, inventoryCostLayers.warehouseId))
    .where(and(
      eq(inventoryCostLayers.organizationId, organizationId),
      eq(warehouses.organizationId, organizationId),
      gt(inventoryCostLayers.qtyRemainingBase, '0'),
      ne(warehouses.warehouseType, 'quarantine_claim'),
      ids ? inArray(inventoryCostLayers.productId, ids) : undefined
    )).groupBy(inventoryCostLayers.productId);
}

export async function listMasterProductsTx(
  tx: TezAccountTx, organizationId: string, hideCost: boolean, opts: MastersOverviewOptions
) {
  const categoryIds = opts.categoryId ? await resolveCategorySubtreeIdsTx(tx, organizationId, [opts.categoryId]) : undefined;
  const stock = stockByProduct(tx, organizationId).as('stock');
  const quantity = sql`COALESCE(${stock.qty}, 0)`;
  const stockFilter = stockBand(quantity, opts.stockFilter);
  const joinStock = Boolean(stockFilter || opts.sortBy === 'stockOnHand');
  const where = and(
    eq(products.organizationId, organizationId),
    buildSearchTextTokenSql(opts.q ?? ''),
    opts.recordStatus && opts.recordStatus !== 'all' ? eq(products.status, opts.recordStatus) : undefined,
    categoryIds ? inArray(products.categoryId, categoryIds) : undefined,
    opts.businessUnitId ? eq(products.defaultBusinessUnitId, opts.businessUnitId) : undefined,
    listAmountRange(products.salePriceMinor, opts.minAmount, opts.maxAmount),
    stockFilter
  );
  const order = buildAllowlistedOrder({
    map: {
      code: products.code, name: products.name, salePrice: products.salePriceMinor,
      sku: products.sku, barcode: products.barcode, status: products.status, createdAt: products.createdAt,
      stockOnHand: quantity,
      category: sql`(select ${categories.name} from ${categories} where ${categories.id} = ${products.categoryId}
        and ${categories.organizationId} = ${organizationId})`,
      ...(hideCost ? {} : { purchaseCost: products.purchaseCostMinor }),
    },
    sortBy: opts.sortBy, sortDir: opts.sortDir,
    fallback: [asc(products.name), asc(products.id)], tieBreaker: products.id,
  });
  const query = tx.select({
    product: products,
    qty: joinStock ? quantity : sql`0`,
    total: sql<number>`COUNT(*) OVER ()::int`,
  }).from(products);

  if (joinStock) {
    query.leftJoin(stock, eq(stock.productId, products.id));
  }

  const filtered = query.where(where).orderBy(...order);
  const rows = await (opts.limit ? filtered.limit(opts.limit).offset(opts.offset ?? 0) : filtered);
  let total = rows[0]?.total ?? 0;

  if (!rows.length && opts.offset) {
    const counter = tx.select({ total: count() }).from(products);

    if (stockFilter) {
      counter.leftJoin(stock, eq(stock.productId, products.id));
    }

    total = (await counter.where(where))[0]?.total ?? 0;
  }

  const ids = opts.limit ? rows.map((row) => row.product.id) : undefined;
  const quantities = !joinStock && rows.length ? await stockByProduct(tx, organizationId, ids) : [];
  const stockById = new Map(quantities.map((row) => [row.productId, Number(row.qty)]));

  return {
    total,
    rows: rows.map(({ product, qty }) => serializeProduct(product, stockById.get(product.id) ?? Number(qty), hideCost)),
  };
}
