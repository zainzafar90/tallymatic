import { toMinor, type MinorUnits } from '@tezaccount/shared';
import { AccountingValidationError } from './errors.js';
import type { CostLayer } from './fifo.js';

const QTY_SCALE = 10_000n;

function toScaledQty(qty: number): bigint {
  if (!Number.isFinite(qty) || qty < 0) {
    throw new AccountingValidationError(`Invalid quantity: ${qty}`, 'INVALID_QUANTITY');
  }

  return toMinor(qty, 4);
}

function exactLayerCost(qty: number, unitCostMinor: MinorUnits): MinorUnits {
  const scaledQty = toScaledQty(qty);

  return (scaledQty * unitCostMinor + QTY_SCALE / 2n) / QTY_SCALE;
}

export type LandedCostMethod = 'by_value' | 'by_qty' | 'exact';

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
  targetLayers: Array<CostLayer & { originalCostMinor?: MinorUnits }>,
  totalChargesMinor: MinorUnits,
  method: LandedCostMethod = 'by_value',
  exactByLayerId?: Readonly<Record<string, MinorUnits>>
): LandedCostResult {
  if (totalChargesMinor <= 0n) {
    throw new AccountingValidationError('Landed cost charges must be positive', 'INVALID_LANDED_COST');
  }

  if (targetLayers.length === 0) {
    throw new AccountingValidationError('At least one target cost layer is required', 'MISSING_LAYERS');
  }

  let raw: Array<{ layer: CostLayer; share: MinorUnits; rem: MinorUnits }>;

  if (method === 'exact') {
    if (!exactByLayerId) {
      throw new AccountingValidationError('Exact landed cost allocation requires exactByLayerId map', 'MISSING_EXACT_ALLOCATION');
    }

    let sumExact = 0n;

    raw = targetLayers.map((layer) => {
      const share = exactByLayerId[layer.id];

      if (share === undefined || share < 0n) {
        throw new AccountingValidationError(`Missing or negative exact landed cost for layer ${layer.id}`, 'INVALID_EXACT_ALLOCATION');
      }

      sumExact += share;

      return { layer, share, rem: 0n };
    });

    if (sumExact !== totalChargesMinor) {
      throw new AccountingValidationError(
        `Exact landed cost allocations (${sumExact}) must equal totalChargesMinor (${totalChargesMinor})`,
        'EXACT_ALLOCATION_MISMATCH'
      );
    }
  } else {
    const weights = targetLayers.map((layer) =>
      method === 'by_value'
        ? layer.originalCostMinor ?? exactLayerCost(layer.qtyIn, layer.unitCostMinor)
        : toScaledQty(layer.qtyIn)
    );
    const totalWeight = weights.reduce((sum, weight) => sum + weight, 0n);

    if (totalWeight <= 0n) {
      throw new AccountingValidationError('Total weight for landed cost allocation must be positive', 'INVALID_WEIGHT');
    }

    raw = targetLayers.map((layer, index) => {
      const weight = weights[index] ?? 0n;
      const numerator = totalChargesMinor * weight;

      return { layer, share: numerator / totalWeight, rem: numerator % totalWeight };
    });

    const distributed = raw.reduce((sum, row) => sum + row.share, 0n);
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
    }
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
