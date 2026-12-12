import { and, asc, eq, isNull } from 'drizzle-orm';
import { auditLogs, fulfillmentNotes, salesOrderLines, salesOrders, withTenantTx, type TezAccountDb } from '@tezaccount/db';
import type { VoidDocumentInput } from '@tezaccount/shared';
import { DomainError, NotFoundError, StateConflictError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { todayIsoDate } from '../../infra/tenant-context.js';
import { assertDateNotLockedTx } from '../ledger/lock-date.helper.js';
import { restoreFifoConsumptionsTx } from '../ledger/subledger-void-clearing.helper.js';
import { loadDispatchStockTx } from './sales-dispatch-stock.js';
import { lockShipmentsTx, orderPortion } from './sales-order-quantities.js';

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
        const { notes, quantities } = await lockShipmentsTx(tx, order, lines);
        const pending = and(
          eq(fulfillmentNotes.organizationId, organizationId), eq(fulfillmentNotes.sourceOrderId, orderId),
          eq(fulfillmentNotes.docType, 'GDN'), eq(fulfillmentNotes.status, 'dispatched'), isNull(fulfillmentNotes.linkedInvoiceId)
        );
        const note = notes.find(row => row.id === noteId.toLowerCase() && row.status === 'dispatched');

        if (!note) {
          throw new StateConflictError('Expected an uninvoiced dispatch for this Sales Order');
        }

        if (voidDate < note.docDate || voidDate > todayIsoDate()) {
          throw new DomainError('Void date must be between dispatch and today');
        }

        await assertDateNotLockedTx(tx, organizationId, actorId, voidDate);
        const { selected, save } = orderPortion(order, lines, 'voidDispatch', quantities([note]));

        await loadDispatchStockTx(tx, order, selected, [note]);
        const [removed] = await tx.update(fulfillmentNotes).set({ status: 'cancelled', dispatchVoidedOn: voidDate })
          .where(and(pending, eq(fulfillmentNotes.id, noteId))).returning({ id: fulfillmentNotes.id });

        if (!removed) {
          throw new StateConflictError('Dispatch changed while voiding');
        }

        await restoreFifoConsumptionsTx(tx, organizationId, 'GDN', noteId);
        await save(tx);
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
