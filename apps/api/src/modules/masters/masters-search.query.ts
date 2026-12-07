import { and, asc, eq, ilike, inArray, ne, or, sql } from 'drizzle-orm';
import {
  customers,
  inventoryCostLayers,
  products,
  stockLots,
  suppliers,
  warehouses,
  withTenantTx,
  type TallymaticDb,
} from '@tallymatic/db';
import { minorToNumber } from '@tallymatic/shared';
import { resolveTenantDefaultsTx, type ActorRole } from '../../infra/tenant-context.js';
import { isCostHiddenForActorTx } from '../pdf/pdf-access.helper.js';

export interface MastersSearchInput {
  type: 'products' | 'customers' | 'suppliers';
  q?: string;
  limit?: number;
  offset?: number;
}

export async function searchMastersEntity(
  db: TallymaticDb,
  organizationId: string,
  input: MastersSearchInput,
  actor?: { actorId?: string; actorRole: ActorRole; hideCostAndMargin?: boolean; permissions?: Record<string, string[]> }
) {
  const limit = Math.min(Math.max(input.limit ?? 40, 1), 100);
  const offset = Math.max(input.offset ?? 0, 0);
  const q = (input.q ?? '').trim();
  const qLower = q.toLowerCase();
  const likePattern = `%${q}%`;

  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      if (input.type === 'customers') {
        const hideTokens = actor?.actorRole === 'viewer';
        const whereClause = q
          ? and(
              eq(customers.organizationId, organizationId),
              or(ilike(customers.businessName, likePattern), ilike(customers.accountNumber, likePattern), ilike(customers.phone, likePattern))
            )
          : eq(customers.organizationId, organizationId);
        const rankExpr = q
          ? sql<number>`CASE WHEN LOWER(${customers.accountNumber}) = ${qLower} THEN 0 WHEN LOWER(${customers.businessName}) LIKE ${`${qLower}%`} THEN 1 WHEN LOWER(${customers.accountNumber}) LIKE ${`${qLower}%`} THEN 2 ELSE 3 END`
          : sql<number>`0`;

        const [[cnt], rows] = await Promise.all([
          tx.select({ cnt: sql<number>`COUNT(*)::int` }).from(customers).where(whereClause),
          tx.select().from(customers).where(whereClause).orderBy(asc(rankExpr), asc(customers.businessName)).limit(limit).offset(offset),
        ]);

        return {
          type: 'customers' as const, query: q, total: cnt?.cnt ?? 0, limit, offset,
          items: rows.map((c) => ({
            id: c.id, accountNumber: c.accountNumber, businessName: c.businessName,
            phone: c.phone ?? '', termDays: c.termDays,
            creditLimit: minorToNumber(c.creditLimitMinor),
            defaultDiscountPct: c.defaultDiscountBps / 100,
            liveKhataToken: hideTokens ? null : c.liveKhataToken, status: c.status,
          })),
        };
      }

      if (input.type === 'suppliers') {
        const whereClause = q
          ? and(
              eq(suppliers.organizationId, organizationId),
              or(ilike(suppliers.businessName, likePattern), ilike(suppliers.accountNumber, likePattern), ilike(suppliers.phone, likePattern))
            )
          : eq(suppliers.organizationId, organizationId);
        const rankExpr = q
          ? sql<number>`CASE WHEN LOWER(${suppliers.accountNumber}) = ${qLower} THEN 0 WHEN LOWER(${suppliers.businessName}) LIKE ${`${qLower}%`} THEN 1 ELSE 2 END`
          : sql<number>`0`;

        const [[cnt], rows] = await Promise.all([
          tx.select({ cnt: sql<number>`COUNT(*)::int` }).from(suppliers).where(whereClause),
          tx.select().from(suppliers).where(whereClause).orderBy(asc(rankExpr), asc(suppliers.businessName)).limit(limit).offset(offset),
        ]);

        return {
          type: 'suppliers' as const, query: q, total: cnt?.cnt ?? 0, limit, offset,
          items: rows.map((s) => ({
            id: s.id, accountNumber: s.accountNumber, businessName: s.businessName,
            phone: s.phone ?? '', termDays: s.termDays, status: s.status,
          })),
        };
      }

      const hideCost = actor
        ? await isCostHiddenForActorTx(tx, organizationId, actor.actorId, actor.actorRole, actor.permissions, actor.hideCostAndMargin)
        : false;
      const defaults = await resolveTenantDefaultsTx(tx, organizationId);
      const whereClause = q
        ? and(
            eq(products.organizationId, organizationId),
            or(ilike(products.code, likePattern), ilike(products.name, likePattern), ilike(products.sku, likePattern), ilike(products.barcode, likePattern))
          )
        : eq(products.organizationId, organizationId);
      const rankExpr = q
        ? sql<number>`CASE WHEN LOWER(${products.code}) = ${qLower} THEN 0 WHEN LOWER(${products.code}) LIKE ${`${qLower}%`} THEN 1 WHEN LOWER(${products.name}) LIKE ${`${qLower}%`} THEN 2 ELSE 3 END`
        : sql<number>`0`;

      const [[cnt], rows] = await Promise.all([
        tx.select({ cnt: sql<number>`COUNT(*)::int` }).from(products).where(whereClause),
        tx.select().from(products).where(whereClause).orderBy(asc(rankExpr), asc(products.code)).limit(limit).offset(offset),
      ]);
      const prodIds = rows.map((p) => p.id);
      const [stockAgg, lotRows] = prodIds.length > 0
        ? await Promise.all([
            tx
              .select({ productId: inventoryCostLayers.productId, qty: sql<string>`COALESCE(SUM(${inventoryCostLayers.qtyRemainingBase}), 0)` })
              .from(inventoryCostLayers)
              .innerJoin(warehouses, eq(warehouses.id, inventoryCostLayers.warehouseId))
              .where(and(eq(inventoryCostLayers.organizationId, organizationId), inArray(inventoryCostLayers.productId, prodIds), sql`${inventoryCostLayers.qtyRemainingBase} > 0`, ne(warehouses.warehouseType, 'quarantine_claim')))
              .groupBy(inventoryCostLayers.productId),
            tx
              .select({ id: stockLots.id, productId: stockLots.productId, lotCode: stockLots.lotCode, qtyRemainingBase: stockLots.qtyRemainingBase, supplierWarrantyUntil: stockLots.supplierWarrantyUntil })
              .from(stockLots)
              .where(and(eq(stockLots.organizationId, organizationId), eq(stockLots.warehouseId, defaults.mainWarehouseId), inArray(stockLots.productId, prodIds), sql`${stockLots.qtyRemainingBase} > 0`)),
          ])
        : [[], []];

      const stockByProd = new Map(stockAgg.map((r) => [r.productId, Number(r.qty)]));
      const lotsByProd = new Map<string, Array<{ id: string; lotCode: string; qtyRemaining: number; supplierWarrantyUntil: string | null }>>();

      for (const l of lotRows) {
        const list = lotsByProd.get(l.productId) ?? [];

        list.push({ id: l.id, lotCode: l.lotCode, qtyRemaining: Number(l.qtyRemainingBase), supplierWarrantyUntil: l.supplierWarrantyUntil });
        lotsByProd.set(l.productId, list);
      }

      return {
        type: 'products' as const, query: q, total: cnt?.cnt ?? 0, limit, offset,
        items: rows.map((p) => ({
          id: p.id, code: p.code, sku: p.sku, name: p.name, productType: p.productType,
          defaultBusinessUnitId: p.defaultBusinessUnitId,
          salePrice: minorToNumber(p.salePriceMinor),
          purchaseCost: hideCost ? 0 : minorToNumber(p.purchaseCostMinor),
          lowStockThreshold: p.lowStockThreshold,
          stockOnHand: stockByProd.get(p.id) ?? 0,
          lots: lotsByProd.get(p.id) ?? [],
          status: p.status,
        })),
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}
