import type { MinorUnits } from '@tallymatic/shared';
import { AccountingValidationError } from './errors.js';

const QTY_SCALE = 10000n;

function toScaledQty(qty: number): bigint {
  return BigInt(Math.round(qty * Number(QTY_SCALE)));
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
    if (layer.qtyRemaining <= 0) {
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
  const availableScaled = eligible.reduce((sum, layer) => sum + toScaledQty(layer.qtyRemaining), 0n);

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
    const takeScaled = leftScaled < remScaled ? leftScaled : remScaled;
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

export interface LandedCostResult {
  allocations: Array<{
    layerId: string;
    allocatedTotalMinor: MinorUnits;
    addedPerUnitMinor: MinorUnits;
    inventoryCapitalizedMinor: MinorUnits;
    cogsCatchupMinor: MinorUnits;
  }>;
  totalCapitalizedMinor: MinorUnits;
  totalCogsCatchupMinor: MinorUnits;
}

export function applyLandedCostAllocation(
  targetLayers: CostLayer[],
  totalChargesMinor: MinorUnits,
  method: 'by_value' | 'by_qty' = 'by_value'
): LandedCostResult {
  if (totalChargesMinor <= 0n) {
    throw new AccountingValidationError('Landed cost charges must be positive', 'INVALID_LANDED_COST');
  }

  if (targetLayers.length === 0) {
    throw new AccountingValidationError('At least one target cost layer is required', 'MISSING_LAYERS');
  }

  const weights = targetLayers.map((layer) =>
    method === 'by_value'
      ? exactLayerCost(layer.qtyIn, layer.unitCostMinor)
      : toScaledQty(layer.qtyIn)
  );
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0n);

  if (totalWeight <= 0n) {
    throw new AccountingValidationError('Total weight for landed cost allocation must be positive', 'INVALID_WEIGHT');
  }

  const raw = targetLayers.map((layer, index) => {
    const weight = weights[index] ?? 0n;
    const numerator = totalChargesMinor * weight;

    return { layer, share: numerator / totalWeight, rem: numerator % totalWeight };
  });

  let distributed = raw.reduce((sum, row) => sum + row.share, 0n);
  let pennies = totalChargesMinor - distributed;

  raw.sort((a, b) => {
    if (b.rem !== a.rem) {
      return b.rem > a.rem ? 1 : -1;
    }

    return a.layer.id.localeCompare(b.layer.id);
  });

  for (const row of raw) {
    if (pennies <= 0n) {
      break;
    }

    row.share += 1n;
    pennies -= 1n;
    distributed += 1n;
  }

  let totalCapitalizedMinor = 0n;
  let totalCogsCatchupMinor = 0n;

  const allocations = raw.map(({ layer, share }) => {
    const qtyInScaled = toScaledQty(layer.qtyIn);
    const qtyRemScaled = toScaledQty(layer.qtyRemaining);
    const safeIn = qtyInScaled > 0n ? qtyInScaled : QTY_SCALE;
    const addedPerUnitMinor = (share * QTY_SCALE) / safeIn;
    const inventoryCapitalizedMinor = (share * qtyRemScaled) / safeIn;
    const cogsCatchupMinor = share - inventoryCapitalizedMinor;

    totalCapitalizedMinor += inventoryCapitalizedMinor;
    totalCogsCatchupMinor += cogsCatchupMinor;

    return {
      layerId: layer.id,
      allocatedTotalMinor: share,
      addedPerUnitMinor,
      inventoryCapitalizedMinor,
      cogsCatchupMinor,
    };
  });

  return { allocations, totalCapitalizedMinor, totalCogsCatchupMinor };
}
