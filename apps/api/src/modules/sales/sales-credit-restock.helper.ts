import type { costLayerConsumptions, salesInvoiceLines, stockLots } from '@tallymatic/db';

const QTY_SCALE = 10_000n;

export function toScaledQty(qty: number | string): bigint {
  return BigInt(Math.round(Number(qty) * 10_000));
}

export interface CreditRestockBucket {
  qtyScaled: bigint;
  costMinor: bigint;
  unitCostMinor: bigint;
  supplierId: string | null;
  mfgDate: string | null;
  shelfExpiryDate: string | null;
  supplierWarrantyUntil: string | null;
}

export function buildRestockBuckets(params: {
  lineCons: Array<typeof costLayerConsumptions.$inferSelect>;
  layerLotById: Map<string, string | null>;
  lotById: Map<string, typeof stockLots.$inferSelect>;
  orig: typeof salesInvoiceLines.$inferSelect;
  prodPurchaseCostMinor: bigint;
  skipScaled: bigint;
  needScaled: bigint;
}): { restockBuckets: CreditRestockBucket[]; cogsRestoreMinor: bigint } {
  const restockBuckets: CreditRestockBucket[] = [];
  let cogsRestoreMinor = 0n;
  let skipScaled = params.skipScaled;
  let needScaled = params.needScaled;

  for (const c of params.lineCons) {
    if (needScaled <= 0n) {
      break;
    }

    const cScaled = toScaledQty(c.qtyConsumedBase);

    if (skipScaled >= cScaled) {
      skipScaled -= cScaled;
      continue;
    }

    const avail = cScaled - skipScaled;
    const take = needScaled < avail ? needScaled : avail;
    const startCost = skipScaled === 0n ? 0n : (c.totalCostMinor * skipScaled + cScaled / 2n) / cScaled;
    const endScaled = skipScaled + take;
    const endCost = endScaled === cScaled ? c.totalCostMinor : (c.totalCostMinor * endScaled + cScaled / 2n) / cScaled;
    const bucketCost = endCost - startCost;
    const lotId = params.layerLotById.get(c.costLayerId) ?? params.orig.lotId;
    const origLot = lotId ? params.lotById.get(lotId) : undefined;
    const restockSupWarr = origLot ? origLot.supplierWarrantyUntil : params.orig.lotSupplierWarrantyUntil;

    skipScaled = 0n;
    needScaled -= take;
    cogsRestoreMinor += bucketCost;
    restockBuckets.push({
      qtyScaled: take, costMinor: bucketCost, unitCostMinor: (bucketCost * QTY_SCALE + take / 2n) / take,
      supplierId: origLot?.supplierId ?? null, mfgDate: origLot?.mfgDate ?? null,
      shelfExpiryDate: origLot?.shelfExpiryDate ?? null,
      supplierWarrantyUntil: restockSupWarr ?? null,
    });
  }

  if (needScaled > 0n) {
    const costMinor = params.prodPurchaseCostMinor > 0n
      ? (params.prodPurchaseCostMinor * needScaled + QTY_SCALE / 2n) / QTY_SCALE
      : 0n;
    const origLot = params.orig.lotId ? params.lotById.get(params.orig.lotId) : undefined;
    const fallbackSupWarr = origLot ? origLot.supplierWarrantyUntil : params.orig.lotSupplierWarrantyUntil;

    cogsRestoreMinor += costMinor;
    restockBuckets.push({
      qtyScaled: needScaled, costMinor, unitCostMinor: params.prodPurchaseCostMinor,
      supplierId: origLot?.supplierId ?? null, mfgDate: origLot?.mfgDate ?? null,
      shelfExpiryDate: origLot?.shelfExpiryDate ?? null,
      supplierWarrantyUntil: fallbackSupWarr ?? null,
    });
  }

  return { restockBuckets, cogsRestoreMinor };
}
