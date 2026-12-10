import { and, eq, gt, sql } from 'drizzle-orm';
import { consumeCostLayers } from '@tezaccount/accounting-core';
import {
  inventoryCostLayers,
  stockLots,
  warehouses,
  type TezAccountTx,
} from '@tezaccount/db';
import { DomainError } from '../../infra/errors.js';

export interface ConsumeInventoryParams {
  productId: string;
  warehouseId: string;
  qty: number;
  method: 'fifo' | 'fefo';
  pinnedLotId?: string;
  supplierId?: string;
  excludeExpiredAsOf?: string;
  allowQuarantine?: boolean;
  excludeLotIds?: Set<string>;
}

export async function consumeInventoryTx(tx: TezAccountTx, params: ConsumeInventoryParams) {
  if (!params.allowQuarantine) {
    const [wh] = await tx
      .select({ warehouseType: warehouses.warehouseType })
      .from(warehouses)
      .where(eq(warehouses.id, params.warehouseId))
      .limit(1);

    if (wh?.warehouseType === 'quarantine_claim') {
      throw new DomainError(
        'Cannot consume sellable stock from a quarantine claim warehouse',
        400,
        'QUARANTINE_STOCK_FORBIDDEN'
      );
    }
  }

  const layerRows = await tx
    .select()
    .from(inventoryCostLayers)
    .where(
      and(
        eq(inventoryCostLayers.productId, params.productId),
        eq(inventoryCostLayers.warehouseId, params.warehouseId),
        gt(inventoryCostLayers.qtyRemainingBase, '0')
      )
    )
    .for('update');

  const lotRows = await tx
    .select()
    .from(stockLots)
    .where(and(eq(stockLots.productId, params.productId), eq(stockLots.warehouseId, params.warehouseId)));
  const lotById = new Map(lotRows.map((lot) => [lot.id, lot]));

  const scopedLayers = layerRows.filter((layer) => {
    if (params.excludeLotIds && layer.lotId && params.excludeLotIds.has(layer.lotId)) {
      return false;
    }

    if (params.supplierId) {
      const lot = layer.lotId ? lotById.get(layer.lotId) : undefined;

      return lot?.supplierId === params.supplierId;
    }

    return true;
  });

  const consumed = consumeCostLayers(
    scopedLayers.map((layer) => {
      const lot = layer.lotId ? lotById.get(layer.lotId) : undefined;

      return {
        id: layer.id,
        productId: layer.productId,
        warehouseId: layer.warehouseId,
        lotId: layer.lotId ?? undefined,
        layerDate: layer.layerDate,
        shelfExpiryDate: lot?.shelfExpiryDate ?? null,
        supplierWarrantyUntil: lot?.supplierWarrantyUntil ?? null,
        qtyIn: Number(layer.qtyInBase),
        qtyRemaining: Number(layer.qtyRemainingBase),
        unitCostMinor: layer.unitCostMinor,
        landedCostPerUnitMinor: layer.landedCostPerUnitMinor,
        remainingCostMinor: layer.remainingCostMinor ?? undefined,
      };
    }),
    params.qty,
    params.method,
    params.pinnedLotId,
    params.excludeExpiredAsOf
  );

  const updatedById = new Map(consumed.updatedLayers.map((layer) => [layer.id, layer]));

  for (const split of consumed.splits) {
    const nextLayer = updatedById.get(split.layerId);

    await tx
      .update(inventoryCostLayers)
      .set({
        qtyRemainingBase:
          nextLayer !== undefined
            ? nextLayer.qtyRemaining.toFixed(4)
            : sql`${inventoryCostLayers.qtyRemainingBase} - ${split.qtyConsumed}::numeric`,
        remainingCostMinor: nextLayer?.remainingCostMinor ?? null,
      })
      .where(eq(inventoryCostLayers.id, split.layerId));

    if (split.lotId) {
      await tx
        .update(stockLots)
        .set({ qtyRemainingBase: sql`${stockLots.qtyRemainingBase} - ${split.qtyConsumed}::numeric` })
        .where(eq(stockLots.id, split.lotId));
    }
  }

  const chosenLotId = params.pinnedLotId ?? consumed.splits[0]?.lotId ?? null;
  const chosenLot = chosenLotId ? (lotById.get(chosenLotId) ?? null) : null;

  return { consumed, chosenLotId, chosenLot };
}
