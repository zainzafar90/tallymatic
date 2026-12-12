import { and, asc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import {
  costLayerConsumptions, fulfillmentNotes, inventoryCostLayers, products, salesOrderLines, salesOrders, type TezAccountTx,
} from '@tezaccount/db';
import { toMinor } from '@tezaccount/shared';
import { StateConflictError } from '../../infra/errors.js';
import type { PreConsumedStockLine } from './invoice-line-builder.js';

const storedLines = z.array(z.object({
  orderLineId: z.string().uuid().optional(),
  productId: z.string().uuid(),
  qty: z.number().positive(),
  consumptionIds: z.array(z.string().uuid()),
  splits: z.array(z.object({ layerId: z.string().uuid() })),
}));

function conflict() {
  return new StateConflictError('Sales Order and dispatch records disagree', 'ORDER_DISPATCH_CONFLICT');
}

export async function loadDispatchStockTx(
  tx: TezAccountTx,
  order: typeof salesOrders.$inferSelect,
  lines: Array<typeof salesOrderLines.$inferSelect>,
  notes: Array<typeof fulfillmentNotes.$inferSelect>
) {
  const byLine = new Map<string, PreConsumedStockLine>();

  if (!notes.length) {
    return byLine;
  }

  const { organizationId } = order;
  const kinds = await tx.select({ id: products.id, type: products.productType }).from(products)
    .where(and(eq(products.organizationId, organizationId), inArray(products.id, lines.map(line => line.productId))));
  const serviceIds = new Set(kinds.filter(row => row.type === 'service').map(row => row.id));
  const rows = await tx.select({
    consumption: costLayerConsumptions,
    warehouseId: inventoryCostLayers.warehouseId, productId: inventoryCostLayers.productId, lotId: inventoryCostLayers.lotId,
  }).from(costLayerConsumptions)
    .innerJoin(inventoryCostLayers, and(
      eq(inventoryCostLayers.id, costLayerConsumptions.costLayerId), eq(inventoryCostLayers.organizationId, organizationId)
    )).where(and(
      eq(costLayerConsumptions.organizationId, organizationId), eq(costLayerConsumptions.consumerType, 'GDN'),
      inArray(costLayerConsumptions.consumerId, notes.map(note => note.id))
    )).orderBy(asc(costLayerConsumptions.id)).for('update', { of: costLayerConsumptions });
  const available = new Map(rows.map(row => [row.consumption.id, row]));
  const quantities = new Map<string, bigint>();

  for (const note of notes) {
    const stored = storedLines.safeParse(note.linesJson);

    if (!stored.success || note.partyId !== order.customerId || note.partyType !== 'customer' ||
      note.warehouseId !== notes[0]?.warehouseId || note.docDate < order.docDate || note.sourceOrderId !== order.id) {
      throw conflict();
    }

    for (const item of stored.data) {
      const matches = lines.filter(line => item.orderLineId ? line.id === item.orderLineId : line.productId === item.productId);
      const line = matches[0];

      if (matches.length !== 1 || !line || line.productId !== item.productId || item.consumptionIds.length !== item.splits.length) {
        throw conflict();
      }

      const result: PreConsumedStockLine = byLine.get(line.id) ?? { lotId: null, totalCostMinor: 0n, consumptionIds: [], splits: [] };
      let consumed = 0n;

      for (const [index, id] of item.consumptionIds.entries()) {
        const row = available.get(id);
        const split = row?.consumption;

        if (!row || !split || split.consumerId !== note.id || split.journalEntryId || split.invoiceLineId ||
          row.warehouseId !== note.warehouseId || row.productId !== line.productId || split.costLayerId !== item.splits[index]?.layerId) {
          throw conflict();
        }

        available.delete(id);
        result.consumptionIds?.push(id);
        result.lotId ??= row.lotId;
        result.totalCostMinor += split.totalCostMinor;
        consumed += toMinor(split.qtyConsumedBase, 4);
        result.splits.push({
          layerId: split.costLayerId, lotId: row.lotId ?? undefined, qtyConsumed: Number(split.qtyConsumedBase),
          unitTotalCostMinor: split.unitTotalCostMinor, totalCostMinor: split.totalCostMinor,
        });
      }

      const qty = toMinor(item.qty, 4);

      if (consumed !== (serviceIds.has(line.productId) ? 0n : qty)) {
        throw conflict();
      }

      quantities.set(line.id, (quantities.get(line.id) ?? 0n) + qty);
      byLine.set(line.id, result);
    }
  }

  if (available.size || lines.some(line => quantities.get(line.id) !== toMinor(line.qtyDispatched, 4))) {
    throw conflict();
  }

  return byLine;
}
