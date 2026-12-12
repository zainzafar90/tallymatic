import { and, asc, eq, gt, ne, sql, type SQL } from 'drizzle-orm';
import { products, stockLots, warehouses, withTenantTx, type TezAccountDb } from '@tezaccount/db';
import { minorToNumber } from '@tezaccount/shared';
import { escapeLikeToken } from '../../infra/pagination.helper.js';

export interface LabelLotOptions {
  limit?: number;
  offset?: number;
  q?: string;
}

function labelFilter(organizationId: string, q?: string): SQL | undefined {
  const clauses = [
    eq(stockLots.organizationId, organizationId),
    gt(stockLots.qtyRemainingBase, '0'),
    ne(warehouses.warehouseType, 'quarantine_claim'),
  ];
  const needle = q?.trim().toLowerCase();

  if (needle) {
    const esc = `%${escapeLikeToken(needle)}%`;

    clauses.push(
      sql`(LOWER(${products.name}) LIKE ${esc} ESCAPE '\\' OR LOWER(${products.code}) LIKE ${esc} ESCAPE '\\' OR LOWER(${stockLots.serialNumber}) LIKE ${esc} ESCAPE '\\' OR LOWER(${stockLots.lotCode}) LIKE ${esc} ESCAPE '\\')`
    );
  }

  return and(...clauses);
}

export async function listLabelLots(db: TezAccountDb, organizationId: string, opts?: LabelLotOptions) {
  const where = labelFilter(organizationId, opts?.q);
  const offset = Math.max(opts?.offset ?? 0, 0);
  const limit = opts?.limit === undefined ? undefined : Math.min(Math.max(opts.limit, 1), 500);

  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const base = tx
        .select({
          lotId: stockLots.id,
          productId: stockLots.productId,
          productCode: products.code,
          productName: products.name,
          barcode: products.barcode,
          salePriceMinor: products.salePriceMinor,
          lotCode: stockLots.lotCode, serialNumber: stockLots.serialNumber,
          warehouseName: warehouses.name,
          qty: stockLots.qtyRemainingBase,
          warranty: stockLots.supplierWarrantyUntil,
        })
        .from(stockLots)
        .innerJoin(products, eq(products.id, stockLots.productId))
        .innerJoin(warehouses, eq(warehouses.id, stockLots.warehouseId))
        .where(where)
        .orderBy(asc(products.name), asc(stockLots.receivedDate), asc(stockLots.id));
      const [rows, [agg]] = await Promise.all([
        limit === undefined ? base : base.limit(limit).offset(offset),
        tx
          .select({ cnt: sql<number>`COUNT(*)::int`, units: sql<string>`COALESCE(SUM(${stockLots.qtyRemainingBase}), 0)::text` })
          .from(stockLots)
          .innerJoin(products, eq(products.id, stockLots.productId))
          .innerJoin(warehouses, eq(warehouses.id, stockLots.warehouseId))
          .where(where),
      ]);

      return {
        totalLabels: agg?.cnt ?? rows.length,
        totalUnits: Number(agg?.units ?? 0),
        labels: rows.map((r) => ({
          lotId: r.lotId,
          productId: r.productId,
          productCode: r.productCode,
          productName: r.productName,
          barcode: r.barcode ?? r.productCode,
          lotCode: r.lotCode, serialNumber: r.serialNumber,
          warehouseName: r.warehouseName,
          qtyRemaining: Number(r.qty),
          supplierWarrantyUntil: r.warranty,
          salePrice: minorToNumber(r.salePriceMinor),
          salePriceMinor: r.salePriceMinor.toString(),
          qrPayload: `TM|${r.productCode}|${r.lotCode}|${r.warranty ?? 'NONE'}`,
        })),
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}
