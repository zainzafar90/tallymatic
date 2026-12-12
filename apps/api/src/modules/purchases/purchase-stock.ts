import { eq } from 'drizzle-orm';
import { inventoryCostLayers, products, stockLots, type TezAccountTx } from '@tezaccount/db';
import { DomainError } from '../../infra/errors.js';
import { requireAvailableSerialsTx } from './purchase-serial-history.js';
import type { PreparedBillLotLine } from './supplier-bill-helpers.js';

export async function createDualClockLotsAndLayersTx(
  tx: TezAccountTx,
  params: {
    organizationId: string;
    warehouseId: string;
    supplierId: string;
    sourceType: 'GRN' | 'VI';
    sourceId: string;
    receivedDate: string;
    lines: PreparedBillLotLine[];
  }
) {
  const lotIds: string[] = [];
  const serialLotIds: string[] = [];

  for (const item of params.lines) {
    if (!item.isStock) {
      continue;
    }

    const [lot] = await tx
      .insert(stockLots)
      .values({
        organizationId: params.organizationId,
        productId: item.productId,
        warehouseId: params.warehouseId,
        supplierId: params.supplierId,
        lotCode: item.lotCode,
        serialNumber: item.serialNumber,
        receivedDate: params.receivedDate,
        mfgDate: item.mfgDate,
        shelfExpiryDate: item.shelfExpiryDate,
        supplierWarrantyUntil: item.supplierWarrantyUntil,
        sourceDocType: params.sourceType,
        sourceDocId: params.sourceId,
        qtyReceivedBase: item.qty.toFixed(4),
        qtyRemainingBase: item.qty.toFixed(4),
      })
      .returning();

    if (!lot) {
      throw new DomainError('Failed to create dual-clock stock lot', 500, 'LOT_INSERT_FAILED');
    }

    if (lot.serialNumber) {
      serialLotIds.push(lot.id);
    }

    lotIds.push(lot.id);
    await tx.insert(inventoryCostLayers).values({
      organizationId: params.organizationId,
      productId: item.productId,
      warehouseId: params.warehouseId,
      lotId: lot.id,
      layerDate: params.receivedDate,
      sourceType: params.sourceType,
      sourceId: params.sourceId,
      qtyInBase: item.qty.toFixed(4),
      qtyRemainingBase: item.qty.toFixed(4),
      unitCostMinor: item.unitCostMinor,
      landedCostPerUnitMinor: 0n,
      remainingCostMinor: item.lineSub,
    });
    await tx.update(products).set({ purchaseCostMinor: item.unitCostMinor }).where(eq(products.id, item.productId));
  }

  /* Acquire active serial uniqueness before checking history. */
  await requireAvailableSerialsTx(tx, serialLotIds, params.receivedDate);

  return lotIds;
}
