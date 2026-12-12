import { and, eq, gt, sql } from 'drizzle-orm';
import { consumeCostLayers } from '@tezaccount/accounting-core';
import {
  inventoryCostLayers,
  stockLots,
  warehouses,
  type TezAccountTx,
} from '@tezaccount/db';
import { toMinor } from '@tezaccount/shared';
import { DomainError, StateConflictError } from '../../infra/errors.js';
import { landedCostLayersTx } from './landed-cost-availability.js';
import { reservedStockTx } from './stock-restoration.js';
import { availableByDate } from './stock-availability.js';

export interface ConsumeInventoryParams {
  productId: string;
  warehouseId: string;
  qty: number;
  method: 'fifo' | 'fefo';
  pinnedLotId?: string;
  serialNumber?: string;
  singleSerialLine?: boolean;
  supplierId?: string;
  lotLimits?: ReadonlyMap<string, bigint>;
  issueDate: string;
  excludeExpired?: boolean;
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

  let pinnedLotId = params.pinnedLotId;

  if (params.serialNumber) {
    const [unit] = await tx.select({ id: stockLots.id }).from(stockLots).where(and(
      eq(stockLots.productId, params.productId), eq(stockLots.warehouseId, params.warehouseId),
      gt(stockLots.qtyRemainingBase, '0'),
      sql`lower(btrim(${stockLots.serialNumber})) = lower(btrim(${params.serialNumber}))`
    ));

    if (!unit || (pinnedLotId && unit.id !== pinnedLotId) || params.qty !== 1) {
      throw new StateConflictError('This serial is unavailable for the selected Product and warehouse', 'SERIAL_UNAVAILABLE');
    }

    pinnedLotId = unit.id;
  }

  const layerRows = await tx
    .select()
    .from(inventoryCostLayers)
    .where(
      and(
        eq(inventoryCostLayers.productId, params.productId),
        eq(inventoryCostLayers.warehouseId, params.warehouseId),
        gt(inventoryCostLayers.qtyRemainingBase, '0'),
        availableByDate(tx, params.issueDate),
        pinnedLotId ? eq(inventoryCostLayers.lotId, pinnedLotId) : undefined
      )
    )
    .orderBy(inventoryCostLayers.id)
    .for('update');

  const lotRows = await tx
    .select()
    .from(stockLots)
    .where(and(eq(stockLots.productId, params.productId), eq(stockLots.warehouseId, params.warehouseId),
      gt(stockLots.qtyRemainingBase, '0'), pinnedLotId ? eq(stockLots.id, pinnedLotId) : undefined));
  const lotById = new Map(lotRows.map((lot) => [lot.id, lot]));

  const ids = layerRows.map(row => row.id);
  const reserved = await reservedStockTx(tx, ids, params.issueDate);
  const laterCharges = await landedCostLayersTx(tx, ids, params.issueDate);
  const scopedLayers = layerRows.filter((layer) => {
    if (params.lotLimits && (!layer.lotId || (params.lotLimits.get(layer.lotId) ?? 0n) <= 0n)) {
      return false;
    }

    if (laterCharges.has(layer.id)) {
      return false;
    }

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

      const held = reserved.get(layer.id) ?? 0n;
      const limit = layer.lotId ? params.lotLimits?.get(layer.lotId) : undefined;
      const excess = params.lotLimits ? toMinor(layer.qtyRemainingBase, 4) - (limit ?? 0n) : 0n;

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
        reservedQtyScaled: excess > held ? excess : held,
        unitCostMinor: layer.unitCostMinor,
        landedCostPerUnitMinor: layer.landedCostPerUnitMinor,
        remainingCostMinor: layer.remainingCostMinor ?? undefined,
      };
    }),
    params.qty,
    params.method,
    pinnedLotId,
    params.excludeExpired ? params.issueDate : undefined
  );

  const updatedById = new Map(consumed.updatedLayers.map((layer) => [layer.id, layer]));

  for (const split of consumed.splits) {
    if (split.lotId && lotById.get(split.lotId)?.serialNumber && (split.qtyConsumed !== 1 || (params.singleSerialLine && params.qty !== 1))) {
      throw new DomainError('Enter one serialized unit per line', 400, 'INVALID_SERIAL_QUANTITY');
    }

    const nextLayer = updatedById.get(split.layerId);

    await tx
      .update(inventoryCostLayers)
      .set({
        qtyRemainingBase: sql`${inventoryCostLayers.qtyRemainingBase} - ${split.qtyConsumed}::numeric`,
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

  const chosenLotId = pinnedLotId ?? consumed.splits[0]?.lotId ?? null;
  const chosenLot = chosenLotId ? (lotById.get(chosenLotId) ?? null) : null;

  return { consumed, chosenLotId, chosenLot };
}
