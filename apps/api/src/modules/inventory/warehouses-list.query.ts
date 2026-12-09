import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { products, stockTransfers, warehouses, withTenantTx, type TallymaticDb } from '@tallymatic/db';
import { minorToNumber } from '@tallymatic/shared';
import { escapeLikeToken } from '../../infra/pagination.helper.js';
import { isCostHiddenForActorTx, type CostActorContext } from '../pdf/pdf-access.helper.js';

export interface PageOptions {
  limit?: number;
  offset?: number;
  q?: string;
}

function clampPage(opts?: PageOptions) {
  return { limit: Math.min(Math.max(opts?.limit ?? 50, 1), 500), offset: Math.max(opts?.offset ?? 0, 0) };
}

export async function listWarehousesPage(db: TallymaticDb, organizationId: string, opts?: PageOptions) {
  const { limit, offset } = clampPage(opts);
  const needle = opts?.q?.trim().toLowerCase();
  const esc = needle ? `%${escapeLikeToken(needle)}%` : null;
  const where = and(
    eq(warehouses.organizationId, organizationId),
    esc ? sql`(LOWER(${warehouses.name}) LIKE ${esc} ESCAPE '\\' OR LOWER(${warehouses.code}) LIKE ${esc} ESCAPE '\\')` : undefined
  );

  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const onHand = sql<string>`COALESCE((SELECT SUM(sl.qty_remaining_base) FROM stock_lots sl WHERE sl.warehouse_id = warehouses.id AND sl.qty_remaining_base > 0), 0)::text`;
      const [rows, [agg]] = await Promise.all([
        tx
          .select({ w: warehouses, onHand })
          .from(warehouses)
          .where(where)
          .orderBy(asc(warehouses.code), asc(warehouses.id))
          .limit(limit)
          .offset(offset),
        tx
          .select({
            cnt: sql<number>`COUNT(*)::int`,
            units: sql<string>`COALESCE(SUM((SELECT SUM(sl.qty_remaining_base) FROM stock_lots sl WHERE sl.warehouse_id = warehouses.id AND sl.qty_remaining_base > 0)), 0)::text`,
          })
          .from(warehouses)
          .where(where),
      ]);

      return {
        totalWarehouses: agg?.cnt ?? rows.length,
        totalUnitsOnHand: Number(Number(agg?.units ?? 0).toFixed(4)),
        warehouses: rows.map(({ w, onHand: units }) => ({
          id: w.id,
          code: w.code,
          name: w.name,
          warehouseType: w.warehouseType,
          isDefault: w.isDefault,
          status: w.status,
          totalUnitsOnHand: Number(Number(units).toFixed(4)),
        })),
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}

export async function listStockTransfersPage(db: TallymaticDb, organizationId: string, opts: PageOptions & { actor?: CostActorContext }) {
  const { limit, offset } = clampPage(opts);
  const needle = opts.q?.trim().toLowerCase();
  const esc = needle ? `%${escapeLikeToken(needle)}%` : null;
  const where = and(
    eq(stockTransfers.organizationId, organizationId),
    esc
      ? sql`(LOWER(${stockTransfers.transferNumber}) LIKE ${esc} ESCAPE '\\' OR EXISTS (SELECT 1 FROM ${products} p WHERE p.id = ${stockTransfers.productId} AND LOWER(p.name) LIKE ${esc} ESCAPE '\\'))`
      : undefined
  );

  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const actor = opts.actor;
      const hideCost = actor
        ? await isCostHiddenForActorTx(tx, organizationId, actor.actorId, actor.actorRole, actor.permissions, actor.hideCostAndMargin)
        : false;
      const [rows, [agg]] = await Promise.all([
        tx
          .select()
          .from(stockTransfers)
          .where(where)
          .orderBy(desc(stockTransfers.transferDate), desc(stockTransfers.createdAt), desc(stockTransfers.id))
          .limit(limit)
          .offset(offset),
        tx
          .select({ cnt: sql<number>`COUNT(*)::int`, cost: sql<string>`COALESCE(SUM(${stockTransfers.totalCostMinor}), 0)::text` })
          .from(stockTransfers)
          .where(where),
      ]);
      const whIds = [...new Set(rows.flatMap((r) => [r.fromWarehouseId, r.toWarehouseId]))];
      const prodIds = [...new Set(rows.map((r) => r.productId))];
      const [whRows, prodRows] = await Promise.all([
        whIds.length > 0 ? tx.select({ id: warehouses.id, name: warehouses.name }).from(warehouses).where(inArray(warehouses.id, whIds)) : Promise.resolve([]),
        prodIds.length > 0 ? tx.select({ id: products.id, name: products.name }).from(products).where(inArray(products.id, prodIds)) : Promise.resolve([]),
      ]);
      const whName = new Map(whRows.map((w) => [w.id, w.name]));
      const prodName = new Map(prodRows.map((p) => [p.id, p.name]));

      return {
        totalTransfers: agg?.cnt ?? rows.length,
        filteredTotalCost: hideCost ? null : minorToNumber(BigInt(agg?.cost ?? '0')),
        transfers: rows.map((tr) => ({
          id: tr.id,
          transferNumber: tr.transferNumber,
          transferDate: tr.transferDate,
          fromWarehouseName: whName.get(tr.fromWarehouseId) ?? 'Source',
          toWarehouseName: whName.get(tr.toWarehouseId) ?? 'Dest',
          productName: prodName.get(tr.productId) ?? 'Product',
          qtyBase: Number(tr.qtyBase),
          totalCost: hideCost ? 0 : minorToNumber(tr.totalCostMinor),
          notes: tr.notes,
        })),
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}
