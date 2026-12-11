import { and, eq } from 'drizzle-orm';
import type { LayerConsumptionSplit } from '@tezaccount/accounting-core';
import { products, stockLots, type TezAccountTx } from '@tezaccount/db';
import type { MinorUnits } from '@tezaccount/shared';
import { DomainError } from '../../infra/errors.js';
import { consumeInventoryTx } from '../inventory/lot-consumption.js';
import type { PreConsumedStockLine } from './invoice-line-builder.js';

export interface ConsumedInvoiceLineStock {
  cogsMinor: MinorUnits;
  splits: LayerConsumptionSplit[];
  chosenLotId: string | null;
  chosenLot: typeof stockLots.$inferSelect | null;
  alreadyRecordedConsumption: boolean;
}

export async function consumeInvoiceLineStockTx(
  tx: TezAccountTx,
  params: {
    organizationId: string;
    warehouseId: string;
    invoiceDate: string;
    product: typeof products.$inferSelect;
    consumeQtyBase: number;
    pinnedLotId?: string;
    preConsumed?: PreConsumedStockLine;
  }
): Promise<ConsumedInvoiceLineStock> {
  if (params.product.productType === 'service') {
    return { cogsMinor: 0n, splits: [], chosenLotId: null, chosenLot: null, alreadyRecordedConsumption: true };
  }

  if (params.preConsumed) {
    const preQty = params.preConsumed.splits.reduce((s, sp) => s + sp.qtyConsumed, 0);

    if (Math.abs(preQty - params.consumeQtyBase) > 0.0001) {
      throw new DomainError('Dispatched GDN quantity does not match invoiced line quantity', 400, 'GDN_QTY_MISMATCH');
    }

    let chosenLot: typeof stockLots.$inferSelect | null = null;

    if (params.preConsumed.lotId) {
      const [lot] = await tx
        .select()
        .from(stockLots)
        .where(and(eq(stockLots.id, params.preConsumed.lotId), eq(stockLots.organizationId, params.organizationId)))
        .limit(1);

      chosenLot = lot ?? null;
    }

    return {
      cogsMinor: params.preConsumed.totalCostMinor,
      splits: params.preConsumed.splits,
      chosenLotId: params.preConsumed.lotId,
      chosenLot,
      alreadyRecordedConsumption: true,
    };
  }

  const method =
    params.product.trackShelfExpiry || params.product.warrantyCapPolicy === 'capped_by_supplier' ? 'fefo' : 'fifo';
  const stockRes = await consumeInventoryTx(tx, {
    productId: params.product.id,
    warehouseId: params.warehouseId,
    qty: params.consumeQtyBase,
    method,
    pinnedLotId: params.pinnedLotId,
    excludeExpiredAsOf: params.invoiceDate,
  });

  return {
    cogsMinor: stockRes.consumed.totalCostMinor,
    splits: stockRes.consumed.splits,
    chosenLotId: stockRes.chosenLotId,
    chosenLot: stockRes.chosenLot,
    alreadyRecordedConsumption: false,
  };
}
