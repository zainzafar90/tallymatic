import type { MinorUnits } from '@tallymatic/shared';
import { AccountingValidationError } from './errors.js';

export interface BomNodeComponent {
  productId: string;
  qtyPerBatch: number;
  subBomId?: string;
  wastageBps?: number;
}

export interface BomGraphNode {
  id: string;
  finishedProductId: string;
  yieldQtyBase: number;
  components: BomNodeComponent[];
}

export interface ExplodedRequirement {
  productId: string;
  qtyBase: number;
}

/* Explode multi-level BOM with cycle guard */
export function explodeBomLeafComponents(
  rootBomId: string,
  bomMap: Map<string, BomGraphNode>,
  qtyToProduce: number
): ExplodedRequirement[] {
  if (!Number.isFinite(qtyToProduce) || qtyToProduce <= 0) {
    throw new AccountingValidationError('Production quantity must be positive', 'INVALID_PRODUCTION_QTY');
  }

  const root = bomMap.get(rootBomId);

  if (!root) {
    throw new AccountingValidationError(`BOM not found: ${rootBomId}`, 'BOM_NOT_FOUND');
  }

  const totals = new Map<string, number>();

  function visit(bom: BomGraphNode, targetOutputQty: number, ancestry: Set<string>, depth: number): void {
    if (depth > 12) {
      throw new AccountingValidationError('BOM nesting depth exceeds maximum of 12 levels', 'BOM_DEPTH_EXCEEDED');
    }

    if (ancestry.has(bom.id)) {
      throw new AccountingValidationError(`Circular BOM reference detected at ${bom.id}`, 'BOM_CYCLE_DETECTED');
    }

    if (bom.yieldQtyBase <= 0) {
      throw new AccountingValidationError('BOM yield quantity must be positive', 'INVALID_BOM_YIELD');
    }

    const nextAncestry = new Set(ancestry);

    nextAncestry.add(bom.id);
    const batchMultiplier = targetOutputQty / bom.yieldQtyBase;

    for (const comp of bom.components) {
      if (comp.qtyPerBatch <= 0) {
        throw new AccountingValidationError('BOM component quantity must be positive', 'INVALID_BOM_COMPONENT');
      }

      const wastageMult = 1 + Math.max(0, comp.wastageBps ?? 0) / 10_000;
      const neededQty = comp.qtyPerBatch * batchMultiplier * wastageMult;

      if (comp.subBomId) {
        const sub = bomMap.get(comp.subBomId);

        if (!sub) {
          throw new AccountingValidationError(`Sub-BOM not found: ${comp.subBomId}`, 'SUB_BOM_NOT_FOUND');
        }

        visit(sub, neededQty, nextAncestry, depth + 1);
      } else {
        const prev = totals.get(comp.productId) ?? 0;

        totals.set(comp.productId, Number((prev + neededQty).toFixed(4)));
      }
    }
  }

  visit(root, qtyToProduce, new Set(), 0);

  return [...totals.entries()].map(([productId, qtyBase]) => ({
    productId,
    qtyBase: Number(qtyBase.toFixed(4)),
  }));
}

export interface AssemblyCostInput {
  qtyProducedBase: number;
  actualWastageQtyBase?: number;
  expectedWastageBps?: number;
  materialCostMinor: MinorUnits;
  laborCostMinor: MinorUnits;
  overheadCostMinor: MinorUnits;
}

export interface AssemblyCostBreakdown {
  capitalizedMaterialMinor: MinorUnits;
  abnormalWastageLossMinor: MinorUnits;
  totalFinishedCostMinor: MinorUnits;
  unitFinishedCostMinor: MinorUnits;
}

export function computeAssemblyCostBreakdown(input: AssemblyCostInput): AssemblyCostBreakdown {
  if (input.qtyProducedBase <= 0) {
    throw new AccountingValidationError('Produced quantity must be positive', 'INVALID_PRODUCTION_QTY');
  }

  if (input.materialCostMinor < 0n || input.laborCostMinor < 0n || input.overheadCostMinor < 0n) {
    throw new AccountingValidationError('Assembly cost inputs cannot be negative', 'NEGATIVE_ASSEMBLY_COST');
  }

  const wastageQty = Math.max(0, input.actualWastageQtyBase ?? 0);
  const totalOutQty = input.qtyProducedBase + wastageQty;
  const expectedBps = Math.max(0, Math.min(9999, input.expectedWastageBps ?? 0));
  const actualBps = totalOutQty > 0 ? Math.round((wastageQty / totalOutQty) * 10_000) : 0;
  const abnormalBps = Math.max(0, actualBps - expectedBps);
  const abnormalWastageLossMinor =
    abnormalBps > 0 ? (input.materialCostMinor * BigInt(abnormalBps) + 5000n) / 10_000n : 0n;
  const capitalizedMaterialMinor = input.materialCostMinor - abnormalWastageLossMinor;
  const totalFinishedCostMinor = capitalizedMaterialMinor + input.laborCostMinor + input.overheadCostMinor;

  if (totalFinishedCostMinor <= 0n) {
    throw new AccountingValidationError('Finished goods total cost must be positive', 'ZERO_ASSEMBLY_COST');
  }

  const qtyScaled = BigInt(Math.round(input.qtyProducedBase * 10_000));
  const unitFinishedCostMinor = (totalFinishedCostMinor * 10_000n + qtyScaled / 2n) / qtyScaled;

  return {
    capitalizedMaterialMinor,
    abnormalWastageLossMinor,
    totalFinishedCostMinor,
    unitFinishedCostMinor,
  };
}
