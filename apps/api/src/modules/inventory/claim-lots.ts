import { and, asc, eq, inArray, sql, sum } from 'drizzle-orm';
import {
  claims, costLayerConsumptions as consumption, inventoryCostLayers as layer, stockLots, type TezAccountTx,
} from '@tezaccount/db';

type ClaimRef = Pick<typeof claims.$inferSelect, 'id' | 'lotId'>;
type IssuedLot = { lotId: string; lotCode: string; serialNumber: string | null; qty: number };

export function claimLotSearch(token: string) {
  return sql`(
    LOWER(${claims.serialNumber}) LIKE ${token} ESCAPE '\\'
    OR EXISTS (SELECT 1 FROM stock_lots s WHERE s.organization_id = ${claims.organizationId}
      AND s.id = ${claims.lotId} AND LOWER(s.lot_code) LIKE ${token} ESCAPE '\\')
    OR EXISTS (SELECT 1 FROM cost_layer_consumptions c
      JOIN inventory_cost_layers l ON l.organization_id = c.organization_id AND l.id = c.cost_layer_id
      JOIN stock_lots s ON s.organization_id = c.organization_id AND s.id = l.lot_id
      WHERE c.organization_id = ${claims.organizationId} AND c.consumer_type = 'CLM' AND c.consumer_id = ${claims.id}
      AND (LOWER(s.lot_code) LIKE ${token} ESCAPE '\\' OR LOWER(s.serial_number) LIKE ${token} ESCAPE '\\'))
  )`;
}

export async function loadClaimLotsTx(tx: TezAccountTx, organizationId: string, page: ClaimRef[]) {
  const soldIds = page.flatMap(claim => claim.lotId ? [claim.lotId] : []);
  const originals = soldIds.length ? await tx.select({ id: stockLots.id, code: stockLots.lotCode })
    .from(stockLots).where(and(eq(stockLots.organizationId, organizationId), inArray(stockLots.id, soldIds))) : [];
  const issued = page.length ? await tx.select({
    claimId: consumption.consumerId, lotId: stockLots.id, lotCode: stockLots.lotCode,
    serialNumber: stockLots.serialNumber, qty: sum(consumption.qtyConsumedBase),
  }).from(consumption)
    .innerJoin(layer, and(eq(layer.organizationId, organizationId), eq(layer.id, consumption.costLayerId)))
    .innerJoin(stockLots, and(eq(stockLots.organizationId, organizationId), eq(stockLots.id, layer.lotId)))
    .where(and(
      eq(consumption.organizationId, organizationId), eq(consumption.consumerType, 'CLM'),
      inArray(consumption.consumerId, page.map(claim => claim.id))
    ))
    .groupBy(consumption.consumerId, stockLots.id)
    .orderBy(asc(stockLots.lotCode), asc(stockLots.id)) : [];
  const replacements = new Map<string, IssuedLot[]>();

  for (const { claimId, qty, ...lot } of issued) {
    const lots = replacements.get(claimId) ?? [];

    lots.push({ ...lot, qty: Number(qty) });
    replacements.set(claimId, lots);
  }

  return { originals: new Map(originals.map(lot => [lot.id, lot.code])), replacements };
}
