import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm';
import {
  customers, inventoryCostLayers, products, stockLots, suppliers, warehouses,
  withTenantTx, type TezAccountDb,
} from '@tezaccount/db';
import { minorToNumber } from '@tezaccount/shared';
import { buildSearchTextTokenSql, escapeLikeToken } from '../../infra/pagination.helper.js';
import { currentRequestBranchId } from '../../infra/request-branch.js';
import { canActorViewPublicKhata, resolveTenantDefaultsTx } from '../../infra/tenant-context.js';
import { isCostHiddenForActorTx } from '../pdf/pdf-access.helper.js';
import { resolveCategorySubtreeIdsTx } from './category-tree.helper.js';
import { assertMastersSearchAccess, type MastersActorContext } from './masters-access.helper.js';

export interface MastersSearchInput {
  type: 'products' | 'customers' | 'suppliers';
  q?: string;
  limit?: number;
  offset?: number;
  inStock?: boolean;
  categoryIds?: string[];
  ids?: string[];
  includeInactive?: boolean;
}

export async function searchMastersEntity(
  db: TezAccountDb,
  organizationId: string,
  input: MastersSearchInput,
  actor?: MastersActorContext
) {
  assertMastersSearchAccess(actor, input.type);

  const limit = Math.min(Math.max(input.limit ?? 40, 1), 100);
  const offset = Math.max(input.offset ?? 0, 0);
  const q = (input.q ?? '').trim();
  const qLower = q.toLowerCase();
  const qPrefix = `${escapeLikeToken(qLower)}%`;
  const tokenMatch = buildSearchTextTokenSql(q);
  const ids = input.ids && input.ids.length > 0 ? input.ids.slice(0, 50) : undefined;

  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      if (input.type === 'customers') {
        const hideTokens = !canActorViewPublicKhata(actor);
        const clauses = [eq(customers.organizationId, organizationId)];

        if (!ids && !input.includeInactive) {
          clauses.push(eq(customers.status, 'active'));
        }

        if (ids) {
          clauses.push(inArray(customers.id, ids));
        } else if (tokenMatch) {
          clauses.push(tokenMatch);
        }

        const whereClause = and(...clauses);
        const orderCols = q
          ? [asc(sql<number>`CASE WHEN LOWER(${customers.accountNumber}) = ${qLower} THEN 0 WHEN LOWER(${customers.businessName}) LIKE ${qPrefix} ESCAPE '\\' THEN 1 WHEN LOWER(${customers.accountNumber}) LIKE ${qPrefix} ESCAPE '\\' THEN 2 ELSE 3 END`), asc(customers.businessName), asc(customers.id)]
          : [asc(customers.businessName), asc(customers.id)];
        const [[cnt], rows] = await Promise.all([
          tx.select({ cnt: sql<number>`COUNT(*)::int` }).from(customers).where(whereClause),
          tx.select().from(customers).where(whereClause).orderBy(...orderCols).limit(limit).offset(offset),
        ]);

        return {
          type: 'customers' as const, query: q, total: cnt?.cnt ?? 0, limit, offset,
          items: rows.map((c) => ({
            id: c.id, accountNumber: c.accountNumber, businessName: c.businessName,
            phone: c.phone ?? '', termDays: c.termDays,
            creditLimit: minorToNumber(c.creditLimitMinor),
            defaultDiscountPct: c.defaultDiscountBps / 100,
            liveKhataToken: !hideTokens && c.portalEnabled && c.status === 'active' ? c.liveKhataToken : null, status: c.status,
          })),
        };
      }

      if (input.type === 'suppliers') {
        const clauses = [eq(suppliers.organizationId, organizationId)];

        if (!ids && !input.includeInactive) {
          clauses.push(eq(suppliers.status, 'active'));
        }

        if (ids) {
          clauses.push(inArray(suppliers.id, ids));
        } else if (tokenMatch) {
          clauses.push(tokenMatch);
        }

        const whereClause = and(...clauses);
        const orderCols = q
          ? [asc(sql<number>`CASE WHEN LOWER(${suppliers.accountNumber}) = ${qLower} THEN 0 WHEN LOWER(${suppliers.businessName}) LIKE ${qPrefix} ESCAPE '\\' THEN 1 ELSE 2 END`), asc(suppliers.businessName), asc(suppliers.id)]
          : [asc(suppliers.businessName), asc(suppliers.id)];
        const [[cnt], rows] = await Promise.all([
          tx.select({ cnt: sql<number>`COUNT(*)::int` }).from(suppliers).where(whereClause),
          tx.select().from(suppliers).where(whereClause).orderBy(...orderCols).limit(limit).offset(offset),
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
        : true;
      const defaults = await resolveTenantDefaultsTx(tx, organizationId);
      const branchWarehouseId = currentRequestBranchId() ? defaults.mainWarehouseId : undefined;
      const clauses = [eq(products.organizationId, organizationId)];

      if (!ids && !input.includeInactive) {
        clauses.push(eq(products.status, 'active'));
      }

      if (ids) {
        clauses.push(inArray(products.id, ids));
      } else if (tokenMatch) {
        clauses.push(tokenMatch);
      }

      if (input.categoryIds && input.categoryIds.length > 0) {
        const expandedIds = await resolveCategorySubtreeIdsTx(tx, organizationId, input.categoryIds);

        clauses.push(inArray(products.categoryId, expandedIds));
      }

      if (input.inStock) {
        clauses.push(sql`EXISTS (
          SELECT 1 FROM inventory_cost_layers icl
          INNER JOIN warehouses w ON w.id = icl.warehouse_id
          WHERE icl.organization_id = ${organizationId}
            AND icl.product_id = ${products.id}
            AND icl.qty_remaining_base > 0
            AND w.warehouse_type <> 'quarantine_claim'
            ${branchWarehouseId ? sql`AND icl.warehouse_id = ${branchWarehouseId}` : sql``}
        )`);
      }

      const whereClause = and(...clauses);
      const orderCols = q
        ? [asc(sql<number>`CASE WHEN LOWER(${products.code}) = ${qLower} THEN 0 WHEN LOWER(${products.code}) LIKE ${qPrefix} ESCAPE '\\' THEN 1 WHEN LOWER(${products.name}) LIKE ${qPrefix} ESCAPE '\\' THEN 2 ELSE 3 END`), asc(products.code), asc(products.id)]
        : [asc(products.code), asc(products.id)];
      const [[cnt], rows] = await Promise.all([
        tx.select({ cnt: sql<number>`COUNT(*)::int` }).from(products).where(whereClause),
        tx.select().from(products).where(whereClause).orderBy(...orderCols).limit(limit).offset(offset),
      ]);
      const prodIds = rows.map((p) => p.id);
      const [stockAgg, lotRows] = prodIds.length > 0
        ? await Promise.all([
            tx
              .select({ productId: inventoryCostLayers.productId, qty: sql<string>`COALESCE(SUM(${inventoryCostLayers.qtyRemainingBase}), 0)` })
              .from(inventoryCostLayers)
              .innerJoin(warehouses, eq(warehouses.id, inventoryCostLayers.warehouseId))
              .where(and(eq(inventoryCostLayers.organizationId, organizationId), inArray(inventoryCostLayers.productId, prodIds), sql`${inventoryCostLayers.qtyRemainingBase} > 0`, ne(warehouses.warehouseType, 'quarantine_claim'), branchWarehouseId ? eq(inventoryCostLayers.warehouseId, branchWarehouseId) : undefined))
              .groupBy(inventoryCostLayers.productId),
            tx
              .select({ id: stockLots.id, productId: stockLots.productId, lotCode: stockLots.lotCode, serialNumber: stockLots.serialNumber, qtyRemainingBase: stockLots.qtyRemainingBase, supplierWarrantyUntil: stockLots.supplierWarrantyUntil })
              .from(stockLots)
              .where(and(eq(stockLots.organizationId, organizationId), eq(stockLots.warehouseId, defaults.mainWarehouseId), inArray(stockLots.productId, prodIds), sql`${stockLots.qtyRemainingBase} > 0`)),
          ])
        : [[], []];

      const stockByProd = new Map(stockAgg.map((r) => [r.productId, Number(r.qty)]));
      const lotsByProd = new Map<string, Array<{ id: string; lotCode: string; serialNumber: string | null; qtyRemaining: number; supplierWarrantyUntil: string | null }>>();

      for (const l of lotRows) {
        const list = lotsByProd.get(l.productId) ?? [];

        list.push({ id: l.id, lotCode: l.lotCode, serialNumber: l.serialNumber, qtyRemaining: Number(l.qtyRemainingBase), supplierWarrantyUntil: l.supplierWarrantyUntil });
        lotsByProd.set(l.productId, list);
      }

      return {
        type: 'products' as const, query: q, total: cnt?.cnt ?? 0, limit, offset,
        items: rows.map((p) => ({
          id: p.id, code: p.code, sku: p.sku, name: p.name, productType: p.productType,
          categoryId: p.categoryId,
          defaultBusinessUnitId: p.defaultBusinessUnitId,
          salePrice: minorToNumber(p.salePriceMinor),
          salePriceMinor: p.salePriceMinor.toString(),
          itemDiscountBps: p.itemDiscountBps,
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
