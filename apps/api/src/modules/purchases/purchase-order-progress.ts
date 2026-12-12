import { and, asc, eq } from 'drizzle-orm';
import { deriveThreeWayOrderStatus, orderMachine, transition, type OrderDocStatus } from '@tezaccount/accounting-core';
import {
  purchaseBillAllocations, purchaseOrderLines, purchaseOrders, type TezAccountTx,
} from '@tezaccount/db';
import { DomainError, NotFoundError, StateConflictError } from '../../infra/errors.js';

export interface OrderChange {
  orderLineId: string;
  received: number;
  billed: number;
}

export async function lockOrderTx(tx: TezAccountTx, sourcePoId: string, supplierId: string) {
  const [po] = await tx.select().from(purchaseOrders)
    .where(and(eq(purchaseOrders.id, sourcePoId), eq(purchaseOrders.supplierId, supplierId)))
    .for('update');

  if (!po) {
    throw new NotFoundError('Linked Purchase Order not found for Supplier');
  }

  const lines = await tx.select().from(purchaseOrderLines)
    .where(eq(purchaseOrderLines.purchaseOrderId, po.id)).orderBy(asc(purchaseOrderLines.id)).for('update');

  return { po, lines };
}

export type LockedOrder = Awaited<ReturnType<typeof lockOrderTx>>;

export async function applyOrderChangesTx(
  tx: TezAccountTx, { po, lines }: LockedOrder, changes: OrderChange[],
  action: 'post' | 'override' | 'reverse' = 'post'
) {
  const byLine = new Map<string, OrderChange>();

  for (const change of changes) {
    const prev = byLine.get(change.orderLineId);

    byLine.set(change.orderLineId, {
      orderLineId: change.orderLineId,
      received: change.received + (prev?.received ?? 0),
      billed: change.billed + (prev?.billed ?? 0),
    });
  }

  const next = lines.map((line, i) => {
    const change = byLine.get(line.id);
    const qtyOrdered = Number(line.qtyOrderedBase);
    const qtyReceived = Number((Number(line.qtyReceivedBase) + (change?.received ?? 0)).toFixed(4));
    const qtyBilled = Number((Number(line.qtyBilledBase) + (change?.billed ?? 0)).toFixed(4));

    if (qtyReceived < qtyBilled || qtyBilled < 0) {
      throw new StateConflictError('Purchase Order quantities disagree with the source documents');
    }

    if (action === 'post' && change && qtyReceived > qtyOrdered) {
      throw new DomainError('Cannot receive more than the ordered quantity', 400, 'PO_OVERBILLING_REJECTED');
    }

    return { id: line.id, lineNo: i + 1, qtyOrdered, qtyReceived, qtyBilled };
  });
  const ctx = { lines: next, allowOverbilling: true };
  const status = deriveThreeWayOrderStatus(ctx);

  if (action !== 'reverse') {
    transition(orderMachine, po.status as OrderDocStatus, status === 'fulfilled' ? 'COMPLETE' : 'RECORD_PARTIAL', ctx);
  } else if (!['partially_fulfilled', 'fulfilled'].includes(po.status)) {
    throw new StateConflictError('Purchase Order has no posted quantities to reverse');
  }

  for (const row of next) {
    if (byLine.delete(row.id)) {
      await tx.update(purchaseOrderLines)
        .set({ qtyReceivedBase: row.qtyReceived.toFixed(4), qtyBilledBase: row.qtyBilled.toFixed(4) })
        .where(eq(purchaseOrderLines.id, row.id));
    }
  }

  const updated = await tx.update(purchaseOrders).set({ status })
    .where(and(eq(purchaseOrders.id, po.id), eq(purchaseOrders.status, po.status))).returning({ id: purchaseOrders.id });

  if (updated.length !== 1 || byLine.size) {
    throw new StateConflictError('Purchase Order has changed');
  }
}

export function directOrderAllocations(
  order: LockedOrder, incoming: Array<{ productId: string; qty: number }>, allowOverbilling: boolean
) {
  if (!incoming.length) {
    throw new DomainError('Purchase Order linkage requires at least one product line', 400, 'PO_REQUIRES_PRODUCT_LINES');
  }

  const pending = new Map<string, number>();
  const last = new Map(order.lines.map(l => [l.productId, l.id]));

  for (const item of incoming) {
    if (!last.has(item.productId) && !allowOverbilling) {
      throw new DomainError('Product is not on the linked Purchase Order', 400, 'PO_UNORDERED_PRODUCT_REJECTED');
    }

    pending.set(item.productId, (pending.get(item.productId) ?? 0) + item.qty);
  }

  const allocations: OrderChange[] = [];

  for (const line of order.lines) {
    if (pending.has(line.productId) && line.qtyReceivedBase !== line.qtyBilledBase) {
      throw new StateConflictError('Bill the outstanding Goods Receipt Note before adding more stock');
    }

    const qty = pending.get(line.productId) ?? 0;
    const open = Math.max(0, Number(line.qtyOrderedBase) - Number(line.qtyReceivedBase));
    const allocated = last.get(line.productId) === line.id ? qty : Math.min(qty, open);

    if (allocated > 0) {
      allocations.push({ orderLineId: line.id, received: allocated, billed: allocated });
      pending.set(line.productId, Number((qty - allocated).toFixed(4)));
    }
  }

  return allocations;
}

export async function reverseBillOrderTx(
  tx: TezAccountTx, order: LockedOrder, billId: string, layers: Array<{ productId: string; qtyInBase: string }>
) {
  const allocations = await tx.select().from(purchaseBillAllocations).where(eq(purchaseBillAllocations.billId, billId));
  const changes = allocations.map(a => ({
    orderLineId: a.orderLineId, billed: -Number(a.qtyBase), received: a.receiptLineId ? 0 : -Number(a.qtyBase),
  }));

  if (!allocations.length) {
    /* Legacy bills predate per-line allocations. */
    const remaining = new Map(order.lines.map(l => [l.id, Number(l.qtyBilledBase)]));

    for (const layer of layers) {
      let qty = Number(layer.qtyInBase);

      for (const line of order.lines) {
        if (line.productId !== layer.productId || !qty) {
          continue;
        }

        const available = remaining.get(line.id) ?? 0;
        const amount = Math.min(qty, available);

        remaining.set(line.id, available - amount);
        changes.push({ orderLineId: line.id, billed: -amount, received: -amount });
        qty = Number((qty - amount).toFixed(4));
      }
    }
  }

  await applyOrderChangesTx(tx, order, changes, 'reverse');
}
