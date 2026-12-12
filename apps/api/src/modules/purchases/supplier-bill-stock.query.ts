import { and, eq } from 'drizzle-orm';
import { goodsReceiptLines, inventoryCostLayers, purchaseBillAllocations, type TezAccountTx } from '@tezaccount/db';
import { mulQtyMinor } from '@tezaccount/shared';

export async function supplierBillStockTx(tx: TezAccountTx, billId: string) {
  const direct = await tx.select().from(inventoryCostLayers)
    .where(and(eq(inventoryCostLayers.sourceType, 'VI'), eq(inventoryCostLayers.sourceId, billId)));

  if (direct.length) {
    return direct.map(row => ({
      productId: row.productId, lotId: row.lotId, qtyInBase: row.qtyInBase, unitCostMinor: row.unitCostMinor,
      lineMinor: mulQtyMinor(Number(row.qtyInBase), row.unitCostMinor),
    }));
  }

  return tx.select({
    productId: inventoryCostLayers.productId, lotId: goodsReceiptLines.lotId, qtyInBase: purchaseBillAllocations.qtyBase,
    unitCostMinor: inventoryCostLayers.unitCostMinor, lineMinor: purchaseBillAllocations.amountMinor,
  }).from(purchaseBillAllocations)
    .innerJoin(goodsReceiptLines, eq(goodsReceiptLines.id, purchaseBillAllocations.receiptLineId))
    .innerJoin(inventoryCostLayers, and(eq(inventoryCostLayers.lotId, goodsReceiptLines.lotId),
      eq(inventoryCostLayers.sourceType, 'GRN'), eq(inventoryCostLayers.sourceId, goodsReceiptLines.receiptId)))
    .where(eq(purchaseBillAllocations.billId, billId));
}
