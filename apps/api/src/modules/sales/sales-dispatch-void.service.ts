import { advanceSalesOrder } from '@tezaccount/accounting-core';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { auditLogs, fulfillmentNotes, salesOrderLines, salesOrders, withTenantTx, type TezAccountDb } from '@tezaccount/db';
import type { VoidDocumentInput } from '@tezaccount/shared';
import { DomainError, NotFoundError, StateConflictError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { todayIsoDate } from '../../infra/tenant-context.js';
import { assertDateNotLockedTx } from '../ledger/lock-date.helper.js';
import { restoreFifoConsumptionsTx } from '../ledger/subledger-void-clearing.helper.js';
import { loadDispatchStockTx } from './sales-dispatch-stock.js';
import { recordSalesOrderProgressTx } from './sales-order-progress.js';

interface VoidDispatch extends VoidDocumentInput {
  organizationId: string;
  actorId: string;
  orderId: string;
  noteId: string;
  idempotencyKey?: string;
}

export function voidSalesDispatch(db: TezAccountDb, input: VoidDispatch) {
  const { organizationId, actorId, idempotencyKey, orderId, noteId, reason } = input;

  return withTenantTx(db, organizationId, async tx => {
    const { result, replayed } = await runIdempotentTx(tx, {
      organizationId, scope: 'void_sales_dispatch', idempotencyKey, statusCode: 200,
      requestPayload: { actorId, orderId, noteId, reason, voidDate: input.voidDate },
      execute: async () => {
        const voidDate = input.voidDate ?? todayIsoDate();
        const [order] = await tx.select().from(salesOrders).where(and(
          eq(salesOrders.organizationId, organizationId), eq(salesOrders.docType, 'SO'), eq(salesOrders.id, orderId)
        )).for('update');

        if (!order) {
          throw new NotFoundError('Sales Order not found');
        }

        const lines = await tx.select().from(salesOrderLines)
          .where(and(eq(salesOrderLines.orderId, orderId), eq(salesOrderLines.organizationId, organizationId)))
          .orderBy(asc(salesOrderLines.lineNo)).for('update');
        const next = advanceSalesOrder(order.status, 'VOID_DISPATCH', lines);
        const pending = and(
          eq(fulfillmentNotes.organizationId, organizationId), eq(fulfillmentNotes.sourceOrderId, orderId),
          eq(fulfillmentNotes.docType, 'GDN'), eq(fulfillmentNotes.status, 'dispatched'), isNull(fulfillmentNotes.linkedInvoiceId)
        );
        const notes = await tx.select().from(fulfillmentNotes).where(pending).orderBy(asc(fulfillmentNotes.id)).for('update');
        const note = notes[0];

        if (!note || notes.length !== 1 || note.id !== noteId) {
          throw new StateConflictError('Expected one uninvoiced dispatch for this Sales Order');
        }

        if (voidDate < note.docDate || voidDate > todayIsoDate()) {
          throw new DomainError('Void date must be between dispatch and today');
        }

        await assertDateNotLockedTx(tx, organizationId, actorId, voidDate);
        await loadDispatchStockTx(tx, order, lines, notes);
        const [removed] = await tx.update(fulfillmentNotes).set({ status: 'cancelled', dispatchVoidedOn: voidDate })
          .where(and(pending, eq(fulfillmentNotes.id, noteId))).returning({ id: fulfillmentNotes.id });

        if (!removed) {
          throw new StateConflictError('Dispatch changed while voiding');
        }

        await restoreFifoConsumptionsTx(tx, organizationId, 'GDN', noteId);
        await tx.update(salesOrderLines).set({ qtyDispatched: '0' })
          .where(and(eq(salesOrderLines.orderId, orderId), eq(salesOrderLines.organizationId, organizationId)));
        await recordSalesOrderProgressTx(tx, order, next);
        await tx.insert(auditLogs).values({
          organizationId, actorId, entityType: 'fulfillment_note', entityId: noteId, eventType: 'void',
          diffJson: { orderId, docNumber: note.docNumber, reason, voidDate },
        });

        return { orderId, noteId, voidDate };
      },
    });

    return { ...result, replayed };
  });
}
