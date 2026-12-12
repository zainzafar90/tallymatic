import { toMinor } from '@tezaccount/shared';
import { and, eq } from 'drizzle-orm';
import {
  inventoryCostLayers,
  salesInvoiceLines,
  stockLots,
  type costLayerConsumptions,
  type TezAccountTx,
} from '@tezaccount/db';

const QTY_SCALE = 10_000n;

export function toScaledQty(qty: number | string): bigint {
  return toMinor(qty, 4);
}

export interface CreditRestockBucket {
  qtyScaled: bigint;
  costMinor: bigint;
  unitCostMinor: bigint;
  supplierId: string | null;
  serialNumber: string | null;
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
      serialNumber: origLot?.serialNumber ?? null,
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
      serialNumber: origLot?.serialNumber ?? null,
      supplierId: origLot?.supplierId ?? null, mfgDate: origLot?.mfgDate ?? null,
      shelfExpiryDate: origLot?.shelfExpiryDate ?? null,
      supplierWarrantyUntil: fallbackSupWarr ?? null,
    });
  }

  return { restockBuckets, cogsRestoreMinor };
}

export async function persistCreditRestockLotsTx(
  tx: TezAccountTx,
  params: {
    organizationId: string;
    scDocId: string;
    scNumber: string;
    creditDate: string;
    restockType: 'good_stock' | 'quarantine_claim';
    quarantineWarehouseId: string;
    defaultMainWarehouseId: string;
    prepared: Array<{
      origLineId: string;
      productId: string;
      productCode: string;
      warehouseId: string | null;
      nextCreditedQtyBase: string;
      isStockItem: boolean;
      restockBuckets: CreditRestockBucket[];
    }>;
  }
): Promise<void> {
  const prodCount = new Map<string, number>();

  for (const item of params.prepared) {
    prodCount.set(item.productId, (prodCount.get(item.productId) ?? 0) + 1);
  }

  for (let iIdx = 0; iIdx < params.prepared.length; iIdx++) {
    const item = params.prepared[iIdx];

    if (!item) {
      continue;
    }

    await tx
      .update(salesInvoiceLines)
      .set({ creditedQtyBase: item.nextCreditedQtyBase })
      .where(and(eq(salesInvoiceLines.id, item.origLineId), eq(salesInvoiceLines.organizationId, params.organizationId)));

    if (!item.isStockItem || item.restockBuckets.length === 0) {
      continue;
    }

    const whId =
      params.restockType === 'quarantine_claim'
        ? params.quarantineWarehouseId
        : (item.warehouseId ?? params.defaultMainWarehouseId);
    const dupLineSuffix = (prodCount.get(item.productId) ?? 0) > 1 ? `-L${iIdx + 1}` : '';

    for (let bIdx = 0; bIdx < item.restockBuckets.length; bIdx++) {
      const bucket = item.restockBuckets[bIdx];

      if (!bucket || bucket.qtyScaled <= 0n) {
        continue;
      }

      const qtyStr = (Number(bucket.qtyScaled) / 10_000).toFixed(4);
      const lotSuffix = item.restockBuckets.length > 1 ? `-${bIdx + 1}` : '';
      const [lot] = await tx
        .insert(stockLots)
        .values({
          organizationId: params.organizationId,
          productId: item.productId,
          warehouseId: whId,
          supplierId: bucket.supplierId, serialNumber: bucket.serialNumber,
          lotCode: `${params.scNumber}-${item.productCode}${dupLineSuffix}${lotSuffix}`,
          receivedDate: params.creditDate,
          mfgDate: bucket.mfgDate,
          shelfExpiryDate: bucket.shelfExpiryDate,
          supplierWarrantyUntil: bucket.supplierWarrantyUntil,
          sourceDocType: 'SC',
          sourceDocId: params.scDocId,
          qtyReceivedBase: qtyStr,
          qtyRemainingBase: qtyStr,
        })
        .returning();

      await tx.insert(inventoryCostLayers).values({
        organizationId: params.organizationId,
        warehouseId: whId,
        productId: item.productId,
        lotId: lot?.id ?? null,
        sourceType: 'SC',
        sourceId: params.scDocId,
        layerDate: params.creditDate,
        qtyInBase: qtyStr,
        qtyRemainingBase: qtyStr,
        unitCostMinor: bucket.unitCostMinor,
        remainingCostMinor: bucket.costMinor,
      });
    }
  }
}
