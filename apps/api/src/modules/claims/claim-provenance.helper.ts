import { asc, eq, inArray } from 'drizzle-orm';
import { computeEffectiveSaleWarranty } from '@tallymatic/accounting-core';
import {
  costLayerConsumptions,
  inventoryCostLayers,
  stockLots,
  type products,
  type salesInvoiceLines,
  type TallymaticTx,
} from '@tallymatic/db';
import type { MinorUnits, WarrantyCapPolicy } from '@tallymatic/shared';
import { DomainError } from '../../infra/errors.js';

const QTY_SCALE = 10000n;

function toScaled(qty: string | number): bigint {
  const numeric = typeof qty === 'string' ? Number(qty) : qty;

  return BigInt(Math.round(numeric * Number(QTY_SCALE)));
}

export interface ClaimedStockProvenance {
  coveredLotId: string | null;
  coveredSupplierId: string | null;
  carryingCostMinor: MinorUnits;
  claimExpiresAt: string | null;
  lotSupplierWarrantyUntil: string | null;
}

export async function resolveClaimedStockProvenanceTx(
  tx: TallymaticTx,
  params: {
    invoiceDate: string;
    line: typeof salesInvoiceLines.$inferSelect;
    product: typeof products.$inferSelect;
    skipScaled: bigint;
    needScaled: bigint;
  }
): Promise<ClaimedStockProvenance> {
  const lineConsumptions = await tx
    .select({
      costLayerId: costLayerConsumptions.costLayerId,
      qtyConsumedBase: costLayerConsumptions.qtyConsumedBase,
      totalCostMinor: costLayerConsumptions.totalCostMinor,
    })
    .from(costLayerConsumptions)
    .where(eq(costLayerConsumptions.invoiceLineId, params.line.id))
    .orderBy(asc(costLayerConsumptions.createdAt), asc(costLayerConsumptions.id));

  const layerIds = [...new Set(lineConsumptions.map((c) => c.costLayerId))];
  const layerRows = layerIds.length > 0
    ? await tx.select({ id: inventoryCostLayers.id, lotId: inventoryCostLayers.lotId, layerDate: inventoryCostLayers.layerDate, createdAt: inventoryCostLayers.createdAt })
        .from(inventoryCostLayers).where(inArray(inventoryCostLayers.id, layerIds))
    : [];
  const layerById = new Map(layerRows.map((l) => [l.id, l]));
  const layerLotById = new Map(layerRows.map((l) => [l.id, l.lotId]));

  const lotIds = [...new Set([params.line.lotId, ...layerRows.map((l) => l.lotId)].filter((id): id is string => Boolean(id)))];
  const lotRows = lotIds.length > 0
    ? await tx.select().from(stockLots).where(inArray(stockLots.id, lotIds))
    : [];
  const lotById = new Map(lotRows.map((l) => [l.id, l]));

  /* Order splits deterministically in exact FEFO/FIFO consumption order (never random UUID order) */
  const isFefo = params.product.trackShelfExpiry || params.product.warrantyCapPolicy === 'capped_by_supplier';
  const orderedConsumptions = [...lineConsumptions].sort((a, b) => {
    const la = layerById.get(a.costLayerId);
    const lb = layerById.get(b.costLayerId);

    if (isFefo) {
      const lotA = la?.lotId ? lotById.get(la.lotId) : undefined;
      const lotB = lb?.lotId ? lotById.get(lb.lotId) : undefined;
      const expA = lotA?.supplierWarrantyUntil ?? lotA?.shelfExpiryDate ?? '9999-12-31';
      const expB = lotB?.supplierWarrantyUntil ?? lotB?.shelfExpiryDate ?? '9999-12-31';

      if (expA !== expB) {
        return expA.localeCompare(expB);
      }
    }

    const dateCmp = (la?.layerDate ?? '').localeCompare(lb?.layerDate ?? '');

    if (dateCmp !== 0) {
      return dateCmp;
    }

    return (la?.createdAt.getTime() ?? 0) - (lb?.createdAt.getTime() ?? 0);
  });

  let skipScaled = params.skipScaled;
  let needScaled = params.needScaled;
  let exactCostMinor = 0n;
  let matchedAnyLayer = false;
  const coveredSuppliers = new Set<string>();
  const coveredWarrantyDeadlines = new Set<string>();
  let coveredLotId: string | null = null;

  for (const c of orderedConsumptions) {
    if (needScaled <= 0n) {
      break;
    }

    const cScaled = toScaled(c.qtyConsumedBase);

    if (cScaled <= 0n || skipScaled >= cScaled) {
      skipScaled -= cScaled;
      continue;
    }

    const avail = cScaled - skipScaled;
    const take = needScaled < avail ? needScaled : avail;

    skipScaled = 0n;
    needScaled -= take;
    matchedAnyLayer = true;
    exactCostMinor += (c.totalCostMinor * take + cScaled / 2n) / cScaled;

    const lid = layerLotById.get(c.costLayerId) ?? null;

    coveredLotId = coveredLotId ?? lid;
    const lot = lid ? lotById.get(lid) : undefined;

    if (lot?.supplierId) {
      coveredSuppliers.add(lot.supplierId);
    }

    coveredWarrantyDeadlines.add(lot?.supplierWarrantyUntil ?? 'NONE');
  }

  if (coveredSuppliers.size > 1 || coveredWarrantyDeadlines.size > 1) {
    throw new DomainError(
      'Claim spans multiple stock lots with different suppliers or warranties; file separate claims per lot quantity',
      400,
      'MULTI_SUPPLIER_SPLIT_CLAIM'
    );
  }

  const fallbackCost = (params.product.purchaseCostMinor * params.needScaled + QTY_SCALE / 2n) / QTY_SCALE;
  const carryingCostMinor = matchedAnyLayer ? exactCostMinor : fallbackCost;
  const effectiveLotId = coveredLotId ?? params.line.lotId;
  const effectiveLot = effectiveLotId ? lotById.get(effectiveLotId) : undefined;
  const coveredSupplierId = [...coveredSuppliers][0] ?? effectiveLot?.supplierId ?? params.product.preferredSupplierId ?? null;

  let claimExpiresAt = params.line.claimExpiresAt;
  let lotSupplierWarrantyUntil = params.line.lotSupplierWarrantyUntil;

  if (effectiveLot && effectiveLot.id !== params.line.lotId) {
    const recomputed = computeEffectiveSaleWarranty(
      params.invoiceDate,
      {
        warrantyCapPolicy: params.product.warrantyCapPolicy as WarrantyCapPolicy,
        defaultCustomerWarrantyDays: params.product.defaultCustomerWarrantyDays,
        supplierWarrantyBufferDays: params.product.supplierWarrantyBufferDays,
      },
      {
        lotId: effectiveLot.id,
        lotCode: effectiveLot.lotCode,
        receivedDate: effectiveLot.receivedDate,
        shelfExpiryDate: effectiveLot.shelfExpiryDate,
        supplierWarrantyUntil: effectiveLot.supplierWarrantyUntil,
      }
    );

    claimExpiresAt = recomputed.claimExpiresAt;
    lotSupplierWarrantyUntil = effectiveLot.supplierWarrantyUntil;
  }

  return { coveredLotId: effectiveLotId, coveredSupplierId, carryingCostMinor, claimExpiresAt, lotSupplierWarrantyUntil };
}
