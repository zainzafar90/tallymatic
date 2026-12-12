import { and, eq, exists, lte, ne, or } from 'drizzle-orm';
import { inventoryCostLayers, stockTransfers, type TezAccountTx } from '@tezaccount/db';

export function availableByDate(tx: TezAccountTx, issueDate: string) {
  /* Transfers retain the original FIFO date. */
  const arrived = tx.select({ id: stockTransfers.id }).from(stockTransfers).where(and(
    eq(stockTransfers.organizationId, inventoryCostLayers.organizationId),
    eq(stockTransfers.id, inventoryCostLayers.sourceId),
    eq(stockTransfers.toWarehouseId, inventoryCostLayers.warehouseId),
    lte(stockTransfers.transferDate, issueDate)
  ));

  return and(
    lte(inventoryCostLayers.layerDate, issueDate),
    or(ne(inventoryCostLayers.sourceType, 'TRF'), exists(arrived))
  );
}
