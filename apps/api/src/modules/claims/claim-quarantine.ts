import { inventoryCostLayers, stockLots, type TezAccountTx } from '@tezaccount/db';
import type { MinorUnits } from '@tezaccount/shared';

export async function createQuarantineStockLotTx(
  tx: TezAccountTx,
  params: {
    organizationId: string;
    productId: string;
    serialNumber: string | null;
    warehouseId: string;
    supplierId: string | null;
    claimNumber: string;
    claimDate: string;
    supplierWarrantyUntil: string | null;
    journalId: string;
    qty: number;
    carryingCostMinor: MinorUnits;
  }
): Promise<string | null> {
  const [qLot] = await tx
    .insert(stockLots)
    .values({
      organizationId: params.organizationId,
      productId: params.productId,
      warehouseId: params.warehouseId,
      supplierId: params.supplierId,
      serialNumber: params.serialNumber,
      lotCode: `QUAR-${params.claimNumber}`,
      receivedDate: params.claimDate,
      supplierWarrantyUntil: params.supplierWarrantyUntil,
      sourceDocType: 'CLM',
      sourceDocId: params.journalId,
      qtyReceivedBase: String(params.qty),
      qtyRemainingBase: String(params.qty),
    })
    .returning();

  if (!qLot) {
    return null;
  }

  const qtyScaled = BigInt(Math.max(1, Math.round(params.qty * 10000)));
  const unitCostMinor = (params.carryingCostMinor * 10000n) / qtyScaled;

  await tx.insert(inventoryCostLayers).values({
    organizationId: params.organizationId,
    productId: params.productId,
    warehouseId: params.warehouseId,
    lotId: qLot.id,
    layerDate: params.claimDate,
    sourceType: 'CLM',
    sourceId: params.journalId,
    qtyInBase: String(params.qty),
    qtyRemainingBase: String(params.qty),
    unitCostMinor,
    remainingCostMinor: params.carryingCostMinor,
  });

  return qLot.id;
}
