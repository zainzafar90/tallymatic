import type { MinorUnits } from '@tallymatic/shared';

export interface CostLayer {
  id: string;
  productId: string;
  warehouseId: string;
  lotId?: string;
  layerDate: string; // YYYY-MM-DD
  shelfExpiryDate?: string | null;
  supplierWarrantyUntil?: string | null;
  qtyIn: number;
  qtyRemaining: number;
  unitCostMinor: MinorUnits;
  landedCostPerUnitMinor: MinorUnits;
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
  pinnedLotId?: string
): ConsumeCostLayersResult {
  if (qtyToConsume <= 0) {
    throw new Error('Quantity to consume must be positive');
  }

  const cloned = layers.map((l) => ({ ...l }));
  const eligible = cloned.filter(
    (l) => l.qtyRemaining > 0 && (!pinnedLotId || l.lotId === pinnedLotId)
  );

  eligible.sort((a, b) => {
    if (method === 'fefo') {
      const expA = a.shelfExpiryDate ?? a.supplierWarrantyUntil ?? '9999-12-31';
      const expB = b.shelfExpiryDate ?? b.supplierWarrantyUntil ?? '9999-12-31';
      if (expA !== expB) return expA.localeCompare(expB);
    }
    if (a.layerDate !== b.layerDate) return a.layerDate.localeCompare(b.layerDate);
    return a.id.localeCompare(b.id);
  });

  const available = eligible.reduce((sum, l) => sum + l.qtyRemaining, 0);
  if (available < qtyToConsume) {
    throw new Error(`Insufficient stock in cost layers: requested ${qtyToConsume}, available ${available}`);
  }

  let left = qtyToConsume;
  const splits: LayerConsumptionSplit[] = [];
  let totalCostMinor = 0n;

  for (const layer of eligible) {
    if (left <= 0) break;
    const take = Math.min(left, layer.qtyRemaining);
    const unitTotal = layer.unitCostMinor + layer.landedCostPerUnitMinor;
    const cost = BigInt(Math.round(take * Number(unitTotal)));

    layer.qtyRemaining -= take;
    left -= take;
    totalCostMinor += cost;

    splits.push({
      layerId: layer.id,
      lotId: layer.lotId,
      qtyConsumed: take,
      unitTotalCostMinor: unitTotal,
      totalCostMinor: cost,
    });
  }

  return {
    splits,
    totalCostMinor,
    updatedLayers: cloned,
  };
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
  if (totalChargesMinor <= 0n) throw new Error('Landed cost charges must be positive');
  if (targetLayers.length === 0) throw new Error('At least one target cost layer is required');

  const weights = targetLayers.map((l) =>
    method === 'by_value'
      ? BigInt(Math.round(l.qtyIn * Number(l.unitCostMinor)))
      : BigInt(Math.round(l.qtyIn * 1000))
  );
  const totalWeight = weights.reduce((s, w) => s + w, 0n);
  if (totalWeight <= 0n) throw new Error('Total weight for landed cost allocation must be positive');

  const raw = targetLayers.map((layer, i) => {
    const w = weights[i]!;
    const num = totalChargesMinor * w;
    return {
      layer,
      share: num / totalWeight,
      rem: num % totalWeight,
    };
  });

  let distributed = raw.reduce((s, r) => s + r.share, 0n);
  let pennies = totalChargesMinor - distributed;
  raw.sort((a, b) => (b.rem !== a.rem ? (b.rem > a.rem ? 1 : -1) : a.layer.id.localeCompare(b.layer.id)));
  for (const r of raw) {
    if (pennies <= 0n) break;
    r.share += 1n;
    pennies -= 1n;
    distributed += 1n;
  }

  let totalCapitalizedMinor = 0n;
  let totalCogsCatchupMinor = 0n;

  const allocations = raw.map(({ layer, share }) => {
    const qtyInBig = BigInt(Math.max(1, Math.round(layer.qtyIn)));
    const qtyRemBig = BigInt(Math.max(0, Math.round(layer.qtyRemaining)));
    const addedPerUnitMinor = share / qtyInBig;
    const inventoryCapitalizedMinor = (share * qtyRemBig) / qtyInBig;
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

  return {
    allocations,
    totalCapitalizedMinor,
    totalCogsCatchupMinor,
  };
}
