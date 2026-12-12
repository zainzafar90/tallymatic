import { toMinor } from '@tezaccount/shared';
import { and, asc, eq, inArray } from 'drizzle-orm';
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
  type TezAccountTx,
} from '@tezaccount/db';
import type { DocumentDraftRef } from '@tezaccount/shared';
import { consumeDocumentDraftTx, draftFingerprint, draftPostingKey } from '../drafts/document-draft.service.js';
import { DomainError, NotFoundError, StateConflictError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { lockShipmentsTx, orderPortion } from './sales-order-quantities.js';
import { assertOrderReopenedTx } from './sales-order-progress.js';
import { resolveTenantDefaultsTx } from '../../infra/tenant-context.js';
import { consumeInventoryTx } from '../inventory/lot-consumption.js';
import { nextDocumentNumberTx } from '../ledger/document-sequence.js';
import { assertDateNotLockedTx } from '../ledger/lock-date.helper.js';

interface DispatchRequest {
  draft?: DocumentDraftRef;
  lines?: Array<{ orderLineId: string; qty: number }>;
  organizationId: string;
  orderId: string;
  expectedVersion?: number;
  docDate: string;
  warehouseId?: string;
  notes?: string;
  actorId?: string;
  idempotencyKey?: string;
}

export async function dispatchSalesOrderGdn(db: TezAccountDb, params: DispatchRequest) {
  return withTenantTx(db, params.organizationId, async (tx) => {
    const { result } = await runIdempotentTx(tx, {
      organizationId: params.organizationId,
      scope: 'POST:/api/sales/orders/dispatch',
      idempotencyKey: draftPostingKey(params),
      requestPayload: {
        orderId: params.orderId, docDate: params.docDate, warehouseId: params.warehouseId, notes: params.notes,
        expectedVersion: params.expectedVersion, lines: params.lines, draft: draftFingerprint(params),
      },
      statusCode: 201,
      execute: () => dispatchOrderTx(tx, params),
    });

    return result;
  });
}

async function dispatchOrderTx(tx: TezAccountTx, params: DispatchRequest) {
  const draft = await consumeDocumentDraftTx(tx, params, 'dispatch');

  if (draft && (draft.kind !== 'dispatch' || draft.orderId !== params.orderId || draft.expectedVersion !== params.expectedVersion)) {
    throw new StateConflictError('The saved dispatch belongs to a different Sales Order revision', 'STALE_DISPATCH');
  }

  await assertDateNotLockedTx(tx, params.organizationId, params.actorId, params.docDate);
  const [order] = await tx.select().from(salesOrders)
    .where(and(eq(salesOrders.id, params.orderId), eq(salesOrders.organizationId, params.organizationId))).for('update');

  if (!order || order.docType !== 'SO') {
    throw new NotFoundError('Sales order not found');
  }

  if (params.expectedVersion !== undefined && params.expectedVersion !== order.version) {
    throw new StateConflictError('Sales Order changed. Refresh before dispatching.', 'ORDER_CHANGED');
  }

  if (params.docDate < order.docDate) {
    throw new DomainError('Dispatch date cannot precede sales order date', 400, 'INVALID_DISPATCH_DATE');
  }

  const original = await tx.select().from(salesOrderLines)
    .where(and(eq(salesOrderLines.orderId, order.id), eq(salesOrderLines.organizationId, params.organizationId)))
    .orderBy(asc(salesOrderLines.lineNo)).for('update');

  if ((params.lines || order.status !== 'approved') && params.expectedVersion === undefined) {
    throw new StateConflictError('Refresh the order before dispatching.', 'ORDER_CHANGED');
  }

  await lockShipmentsTx(tx, order, original);
  const quantities = new Map(params.lines?.map(line => [line.orderLineId.toLowerCase(), toMinor(line.qty, 4)]) ??
    original.flatMap(line => {
      const left = toMinor(line.qtyOrdered, 4) - toMinor(line.qtyDispatched, 4);

      return left ? [[line.id, left] as const] : [];
    }));
  const { selected: lines, save } = orderPortion(order, original, 'dispatch', quantities);

  await assertOrderReopenedTx(tx, order, params.docDate);
  const defaults = await resolveTenantDefaultsTx(tx, params.organizationId, order.branchId ?? undefined);
  const warehouseId = params.warehouseId ?? defaults.mainWarehouseId;
  const [wh] = await tx.select().from(warehouses)
    .where(and(eq(warehouses.id, warehouseId), eq(warehouses.organizationId, params.organizationId)))
    .for('share');

  if (!wh || wh.status !== 'active' || (wh.branchId && wh.branchId !== (order.branchId ?? defaults.branchId))) {
    throw new NotFoundError('Active warehouse not found for this Sales Order');
  }

  if (wh.warehouseType === 'quarantine_claim') {
    throw new DomainError('Cannot dispatch goods from a quarantine claim warehouse', 400, 'QUARANTINE_STOCK_FORBIDDEN');
  }

  const prodRows = await tx.select().from(products)
    .where(and(eq(products.organizationId, params.organizationId), inArray(products.id, lines.map(line => line.productId))))
    .orderBy(asc(products.id)).for('share');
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

  for (const line of lines) {
    const openQty = Number(line.qtyOrdered);
    const prod = prodById.get(line.productId);

    if (!prod || prod.status !== 'active') {
      throw new DomainError('Cannot dispatch an unavailable Product', 400, 'ARCHIVED_PRODUCT');
    }

    if (prod.productType === 'service') {
      dispatchedLines.push({ orderLineId: line.id, productId: line.productId, qty: openQty, lotId: null, totalCostMinor: '0', consumptionIds: [], splits: [] });
      continue;
    }

    const method = prod.trackShelfExpiry || prod.warrantyCapPolicy === 'capped_by_supplier' ? 'fefo' : 'fifo';
    const stockRes = await consumeInventoryTx(tx, {
      productId: prod.id,
      warehouseId,
      qty: openQty,
      singleSerialLine: true,
      method,
      issueDate: params.docDate, excludeExpired: true,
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

  await save(tx);
  await tx.insert(auditLogs).values({
    organizationId: params.organizationId, actorId: params.actorId, eventType: 'dispatch',
    entityType: 'fulfillment_note', entityId: gdn.id, diffJson: { gdnNumber, orderNumber: order.docNumber, warehouseId },
  });

  return { dispatch: { id: gdn.id, docNumber: gdnNumber, orderNumber: order.docNumber, status: 'dispatched' } };
}
