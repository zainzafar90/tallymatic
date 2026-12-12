import { and, eq, inArray } from 'drizzle-orm';
import {
  costLayerConsumptions, inventoryCostLayers, receiptUnitAllocations, type TezAccountTx,
} from '@tezaccount/db';
import { toMinor } from '@tezaccount/shared';
import { StateConflictError } from '../../infra/errors.js';
import { landedCostLayersTx } from '../inventory/landed-cost-availability.js';
import { supplierBillStockTx } from './supplier-bill-stock.query.js';

export async function returnableLotsTx(tx: TezAccountTx, billId: string, productId: string) {
  const rows = await supplierBillStockTx(tx, billId);
  const remaining = new Map<string, bigint>();

  for (const row of rows) {
    if (row.productId === productId && row.lotId) {
      remaining.set(row.lotId, (remaining.get(row.lotId) ?? 0n) + toMinor(row.qtyInBase, 4));
    }
  }

  const credits = tx.select({ id: receiptUnitAllocations.settlementId }).from(receiptUnitAllocations)
    .where(and(eq(receiptUnitAllocations.documentId, billId), eq(receiptUnitAllocations.settlementType, 'VC')));
  const returned = await tx.select({ lotId: inventoryCostLayers.lotId, qty: costLayerConsumptions.qtyConsumedBase })
    .from(costLayerConsumptions)
    .innerJoin(inventoryCostLayers, eq(inventoryCostLayers.id, costLayerConsumptions.costLayerId))
    .where(and(eq(costLayerConsumptions.consumerType, 'VC'), inArray(costLayerConsumptions.consumerId, credits),
      eq(inventoryCostLayers.productId, productId)));

  for (const { lotId, qty } of returned) {
    if (lotId) {
      remaining.set(lotId, (remaining.get(lotId) ?? 0n) - toMinor(qty, 4));
    }
  }

  return remaining;
}

export async function requireSupplierCostTx(tx: TezAccountTx, layerIds: string[]) {
  const charged = await landedCostLayersTx(tx, layerIds);

  if (charged.size) {
    throw new StateConflictError(
      'Stock includes Landed Costs. Separate freight from the Supplier Credit before posting.',
      'SUPPLIER_CREDIT_LANDED_COST'
    );
  }
}
