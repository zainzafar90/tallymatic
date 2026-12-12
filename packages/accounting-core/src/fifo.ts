import { toMinor, type MinorUnits } from '@tezaccount/shared';
import { AccountingValidationError } from './errors.js';

const QTY_SCALE = 10000n;

function toScaledQty(qty: number): bigint {
  return toMinor(qty, 4);
}

function exactLayerCost(qty: number, unitTotalMinor: MinorUnits): MinorUnits {
  return (toScaledQty(qty) * unitTotalMinor + QTY_SCALE / 2n) / QTY_SCALE;
}

export interface CostLayer {
  id: string;
  productId: string;
  warehouseId: string;
  lotId?: string;
  layerDate: string;
  shelfExpiryDate?: string | null;
  supplierWarrantyUntil?: string | null;
  qtyIn: number;
  qtyRemaining: number;
  reservedQtyScaled?: bigint;
  unitCostMinor: MinorUnits;
  landedCostPerUnitMinor: MinorUnits;
  remainingCostMinor?: MinorUnits;
}

export interface LayerConsumptionSplit {
  layerId: string;
  lotId?: string;
  qtyConsumed: number;
  unitTotalCostMinor: MinorUnits;
  totalCostMinor: MinorUnits;
}

export interface ConsumeCostLayersResult {
  splits: LayerConsumptionSplit[];
  totalCostMinor: MinorUnits;
  updatedLayers: CostLayer[];
}

function availableQty(layer: CostLayer) {
  return toScaledQty(layer.qtyRemaining) - (layer.reservedQtyScaled ?? 0n);
}

export function consumeCostLayers(
  layers: CostLayer[],
  qtyToConsume: number,
  method: 'fifo' | 'fefo' = 'fifo',
  pinnedLotId?: string,
  excludeExpiredAsOf?: string
): ConsumeCostLayersResult {
  if (qtyToConsume <= 0) {
    throw new AccountingValidationError('Quantity to consume must be positive', 'INVALID_QTY');
  }

  const cloned = layers.map((layer) => ({ ...layer }));
  const eligible = cloned.filter((layer) => {
    if (availableQty(layer) <= 0n) {
      return false;
    }

    if (excludeExpiredAsOf && layer.shelfExpiryDate && layer.shelfExpiryDate < excludeExpiredAsOf) {
      return false;
    }

    return !pinnedLotId || layer.lotId === pinnedLotId;
  });

  eligible.sort((a, b) => {
    if (method === 'fefo') {
      const expA = a.shelfExpiryDate ?? a.supplierWarrantyUntil ?? '9999-12-31';
      const expB = b.shelfExpiryDate ?? b.supplierWarrantyUntil ?? '9999-12-31';

      if (expA !== expB) {
        return expA.localeCompare(expB);
      }
    }

    if (a.layerDate !== b.layerDate) {
      return a.layerDate.localeCompare(b.layerDate);
    }

    return a.id.localeCompare(b.id);
  });

  const requestedScaled = toScaledQty(qtyToConsume);
  const availableScaled = eligible.reduce((sum, layer) => sum + availableQty(layer), 0n);

  if (availableScaled < requestedScaled) {
    const available = Number(availableScaled) / Number(QTY_SCALE);

    throw new AccountingValidationError(
      `Insufficient stock in cost layers: requested ${qtyToConsume}, available ${available}`,
      'INSUFFICIENT_STOCK'
    );
  }

  let leftScaled = requestedScaled;
  const splits: LayerConsumptionSplit[] = [];
  let totalCostMinor = 0n;

  for (const layer of eligible) {
    if (leftScaled <= 0n) {
      break;
    }

    const remScaled = toScaledQty(layer.qtyRemaining);
    const freeScaled = availableQty(layer);
    const takeScaled = leftScaled < freeScaled ? leftScaled : freeScaled;
    const unitTotal = layer.unitCostMinor + layer.landedCostPerUnitMinor;
    const carryingBefore = layer.remainingCostMinor ?? exactLayerCost(layer.qtyRemaining, unitTotal);

    /* Final take drains exact carrying value */
    const cost =
      takeScaled === remScaled
        ? carryingBefore
        : (carryingBefore * takeScaled) / remScaled;

    const nextRemScaled = remScaled - takeScaled;
    const take = Number(takeScaled) / Number(QTY_SCALE);

    layer.qtyRemaining = Number(nextRemScaled) / Number(QTY_SCALE);
    layer.remainingCostMinor = carryingBefore - cost;
    leftScaled -= takeScaled;
    totalCostMinor += cost;
    splits.push({ layerId: layer.id, lotId: layer.lotId, qtyConsumed: take, unitTotalCostMinor: unitTotal, totalCostMinor: cost });
  }

  return { splits, totalCostMinor, updatedLayers: cloned };
}

export {
  applyLandedCostAllocation,
  type LandedCostMethod,
  type LandedCostResult,
} from './landed-cost.js';
