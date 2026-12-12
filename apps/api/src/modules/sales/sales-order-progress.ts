import { advanceSalesOrder } from '@tezaccount/accounting-core';
import { auditLogs, fulfillmentNotes, journalEntries, salesInvoices, salesOrderLines, salesOrders, withTenantTx, type TezAccountDb, type TezAccountTx } from '@tezaccount/db';
import { and, asc, eq, gt } from 'drizzle-orm';
import { NotFoundError, StateConflictError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';

export async function assertOrderReopenedTx(
  tx: TezAccountTx,
  order: Pick<typeof salesOrders.$inferSelect, 'organizationId' | 'id'>,
  date: string
) {
  const [reversal] = await tx.select({ id: fulfillmentNotes.id }).from(fulfillmentNotes).where(and(
    eq(fulfillmentNotes.organizationId, order.organizationId), eq(fulfillmentNotes.sourceOrderId, order.id),
    eq(fulfillmentNotes.docType, 'GDN'), gt(fulfillmentNotes.dispatchVoidedOn, date)
  )).limit(1);

  const [invoiceReversal] = await tx.select({ id: salesInvoices.id }).from(salesInvoices)
    .innerJoin(journalEntries, and(
      eq(journalEntries.organizationId, salesInvoices.organizationId), eq(journalEntries.id, salesInvoices.voidedByJournalId)
    )).where(and(
      eq(salesInvoices.organizationId, order.organizationId), eq(salesInvoices.sourceOrderId, order.id),
      eq(salesInvoices.status, 'voided'), gt(journalEntries.entryDate, date)
    )).limit(1);

  if (reversal || invoiceReversal) {
    throw new StateConflictError('The document date cannot precede the previous dispatch or Invoice reversal', 'ORDER_NOT_REOPENED');
  }
}

export async function recordSalesOrderProgressTx(
  tx: TezAccountTx,
  order: Pick<typeof salesOrders.$inferSelect, 'organizationId' | 'id' | 'status' | 'version'>,
  status: ReturnType<typeof advanceSalesOrder>
) {
  const [updated] = await tx
    .update(salesOrders)
    .set({ status, version: order.version + 1, updatedAt: new Date() })
    .where(and(
      eq(salesOrders.organizationId, order.organizationId), eq(salesOrders.id, order.id),
      eq(salesOrders.docType, 'SO'), eq(salesOrders.status, order.status), eq(salesOrders.version, order.version)
    ))
    .returning({ id: salesOrders.id });

  if (!updated) {
    throw new StateConflictError('Sales Order changed while posting', 'ORDER_CHANGED');
  }
}

export async function markSalesOrderFulfilled(
  db: TezAccountDb,
  params: { organizationId: string; orderId: string; actorId?: string; idempotencyKey?: string }
) {
  const { organizationId, orderId, actorId, idempotencyKey } = params;

  return withTenantTx(db, organizationId, async tx => {
    const { result } = await runIdempotentTx(tx, {
      organizationId, idempotencyKey,
      scope: 'POST:/api/sales/orders/fulfill',
      requestPayload: { orderId },
      statusCode: 200,
      execute: async () => {
        const [order] = await tx.select().from(salesOrders)
          .where(and(eq(salesOrders.id, orderId), eq(salesOrders.organizationId, organizationId), eq(salesOrders.docType, 'SO')))
          .for('update');

        if (!order) {
          throw new NotFoundError('Sales Order not found');
        }

        const lines = await tx.select().from(salesOrderLines)
          .where(and(eq(salesOrderLines.organizationId, organizationId), eq(salesOrderLines.orderId, orderId)))
          .orderBy(asc(salesOrderLines.lineNo)).for('update');
        const status = advanceSalesOrder(order.status, 'FULFILL', lines);

        await recordSalesOrderProgressTx(tx, order, status);
        await tx.insert(auditLogs).values({
          organizationId, actorId, eventType: 'fulfill', entityType: 'sales_order', entityId: orderId,
          diffJson: { docNumber: order.docNumber, from: order.status, to: status },
        });

        return { id: orderId, docNumber: order.docNumber, status };
      },
    });

    return result;
  });
}
