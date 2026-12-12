import { and, asc, eq, gt, inArray, sql } from 'drizzle-orm';
import { products, stockLots, uoms, warehouses, withTenantTx, type TezAccountDb } from '@tezaccount/db';
import { NotFoundError } from '../../infra/errors.js';

export function getShopifyStock(db: TezAccountDb, organizationId: string, warehouseId: string) {
  return withTenantTx(db, organizationId, async tx => {
    const [warehouse] = await tx.select({ id: warehouses.id, capturedAt: sql<string>`transaction_timestamp()::text` })
      .from(warehouses).where(and(
        eq(warehouses.organizationId, organizationId), eq(warehouses.id, warehouseId),
        eq(warehouses.status, 'active'), inArray(warehouses.warehouseType, ['standard', 'pos_counter'])
      ));

    if (!warehouse) {
      throw new NotFoundError('Warehouse unavailable for comparison');
    }

    const rows = await tx.select({
      code: products.code, name: products.name, sku: products.sku, unit: uoms.code,
      onHand: sql<string>`coalesce(sum(${stockLots.qtyRemainingBase}), 0)::text`,
    }).from(products)
      .leftJoin(uoms, and(eq(uoms.id, products.baseUomId), eq(uoms.organizationId, organizationId)))
      .leftJoin(stockLots, and(
        eq(stockLots.organizationId, organizationId), eq(stockLots.productId, products.id),
        eq(stockLots.warehouseId, warehouse.id), gt(stockLots.qtyRemainingBase, '0')
      ))
      .where(and(eq(products.organizationId, organizationId), inArray(products.productType, ['stock', 'assembly'])))
      .groupBy(products.id, uoms.code).orderBy(asc(products.code));

    return { products: rows, capturedAt: new Date(warehouse.capturedAt).toISOString() };
  }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
}
