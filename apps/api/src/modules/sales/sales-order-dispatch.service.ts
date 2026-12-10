import { and, asc, eq } from 'drizzle-orm';
import {
  auditLogs,
  costLayerConsumptions,
  fulfillmentNotes,
  products,
  salesOrderLines,
  salesOrders,
  warehouses,
  withTenantTx,
  type TezAccountDb,
} from '@tezaccount/db';
import { DomainError, NotFoundError, StateConflictError } from '../../infra/errors.js';
import { resolveTenantDefaultsTx } from '../../infra/tenant-context.js';
import { consumeInventoryTx } from '../inventory/lot-consumption.js';
import { nextDocumentNumberTx } from '../ledger/document-sequence.js';
import { assertDateNotLockedTx } from '../ledger/lock-date.helper.js';

export async function dispatchSalesOrderGdn(
  db: TezAccountDb,
  params: { organizationId: string; orderId: string; docDate: string; warehouseId?: string; notes?: string; actorId?: string }
) {
  return withTenantTx(db, params.organizationId, async (tx) => {
    await assertDateNotLockedTx(tx, params.organizationId, params.actorId, params.docDate);
    const [order] = await tx.select().from(salesOrders)
      .where(and(eq(salesOrders.id, params.orderId), eq(salesOrders.organizationId, params.organizationId))).for('update');

    if (!order || order.docType !== 'SO') {
      throw new NotFoundError('Sales order not found');
    }

    if (order.status === 'cancelled' || order.status === 'completed') {
      throw new StateConflictError(`Cannot dispatch order in status ${order.status}`, 'ORDER_TERMINAL');
    }

    if (params.docDate < order.docDate) {
      throw new DomainError('Dispatch date cannot precede sales order date', 400, 'INVALID_DISPATCH_DATE');
    }

    const lines = await tx.select().from(salesOrderLines)
      .where(and(eq(salesOrderLines.orderId, order.id), eq(salesOrderLines.organizationId, params.organizationId)))
      .orderBy(asc(salesOrderLines.lineNo));
    const openLines = lines.filter((l) => Number(l.qtyOrdered) > Number(l.qtyDispatched));

    if (openLines.length === 0) {
      throw new StateConflictError('All lines on this sales order are already dispatched', 'ALREADY_DISPATCHED');
    }

    const defaults = await resolveTenantDefaultsTx(tx, params.organizationId);
    let warehouseId = defaults.mainWarehouseId;

    if (params.warehouseId) {
      const [wh] = await tx.select({ id: warehouses.id, warehouseType: warehouses.warehouseType }).from(warehouses)
        .where(and(eq(warehouses.id, params.warehouseId), eq(warehouses.organizationId, params.organizationId))).limit(1);

      if (!wh) {
        throw new NotFoundError('Warehouse not found');
      }

      if (wh.warehouseType === 'quarantine_claim') {
        throw new DomainError('Cannot dispatch goods from a quarantine claim warehouse', 400, 'QUARANTINE_STOCK_FORBIDDEN');
      }

      warehouseId = wh.id;
    }

    const prodRows = await tx.select().from(products).where(eq(products.organizationId, params.organizationId));
    const prodById = new Map(prodRows.map((p) => [p.id, p]));
    const gdnNumber = await nextDocumentNumberTx(tx, params.organizationId, order.branchId ?? defaults.branchId, 'GDN', params.docDate);
    const dispatchedLines: Array<{
      orderLineId: string;
      productId: string;
      qty: number;
      lotId: string | null;
      totalCostMinor: string;
      consumptionIds: string[];
      splits: Array<{ layerId: string; lotId?: string; qtyConsumed: number; unitTotalCostMinor: string; totalCostMinor: string }>;
    }> = [];

    for (const line of openLines) {
      const openQty = Number(line.qtyOrdered) - Number(line.qtyDispatched);
      const prod = prodById.get(line.productId);

      if (!prod || prod.productType === 'service') {
        dispatchedLines.push({ orderLineId: line.id, productId: line.productId, qty: openQty, lotId: null, totalCostMinor: '0', consumptionIds: [], splits: [] });
        continue;
      }

      const method = prod.trackShelfExpiry || prod.warrantyCapPolicy === 'capped_by_supplier' ? 'fefo' : 'fifo';
      const stockRes = await consumeInventoryTx(tx, {
        productId: prod.id,
        warehouseId,
        qty: openQty,
        method,
        excludeExpiredAsOf: params.docDate,
      });

      dispatchedLines.push({
        orderLineId: line.id,
        productId: prod.id,
        qty: openQty,
        lotId: stockRes.chosenLotId,
        totalCostMinor: stockRes.consumed.totalCostMinor.toString(),
        consumptionIds: [],
        splits: stockRes.consumed.splits.map((s) => ({
          layerId: s.layerId,
          lotId: s.lotId,
          qtyConsumed: s.qtyConsumed,
          unitTotalCostMinor: s.unitTotalCostMinor.toString(),
          totalCostMinor: s.totalCostMinor.toString(),
        })),
      });
    }

    const [gdn] = await tx.insert(fulfillmentNotes).values({
      organizationId: params.organizationId, branchId: order.branchId ?? defaults.branchId, docType: 'GDN',
      docNumber: gdnNumber, sourceOrderId: order.id, partyType: 'customer', partyId: order.customerId,
      warehouseId, docDate: params.docDate, status: 'dispatched',
      linesJson: dispatchedLines,
      notes: params.notes ?? `Dispatch for ${order.docNumber}`,
    }).returning();

    if (!gdn) {
      throw new DomainError('Failed to create GDN', 500, 'GDN_CREATE_FAILED');
    }

    for (const dl of dispatchedLines) {
      if (dl.splits.length === 0) {
        continue;
      }

      const inserted = await tx.insert(costLayerConsumptions).values(
        dl.splits.map((sp, splitIdx) => ({
          organizationId: params.organizationId,
          costLayerId: sp.layerId,
          consumerType: 'GDN' as const,
          consumerId: gdn.id,
          allocationSeq: splitIdx,
          qtyConsumedBase: String(sp.qtyConsumed),
          unitTotalCostMinor: BigInt(sp.unitTotalCostMinor),
          totalCostMinor: BigInt(sp.totalCostMinor),
        }))
      ).returning({ id: costLayerConsumptions.id });

      dl.consumptionIds = inserted.map((r) => r.id);
    }

    await tx.update(fulfillmentNotes).set({ linesJson: dispatchedLines }).where(eq(fulfillmentNotes.id, gdn.id));

    for (const line of openLines) {
      await tx.update(salesOrderLines).set({ qtyDispatched: line.qtyOrdered }).where(eq(salesOrderLines.id, line.id));
    }

    await tx.update(salesOrders).set({ status: 'dispatched' }).where(eq(salesOrders.id, order.id));
    await tx.insert(auditLogs).values({
      organizationId: params.organizationId, actorId: params.actorId, eventType: 'dispatch',
      entityType: 'fulfillment_note', entityId: gdn.id, diffJson: { gdnNumber, orderNumber: order.docNumber, warehouseId },
    });

    return { dispatch: { id: gdn.id, docNumber: gdnNumber, orderNumber: order.docNumber, status: 'dispatched' } };
  });
}
