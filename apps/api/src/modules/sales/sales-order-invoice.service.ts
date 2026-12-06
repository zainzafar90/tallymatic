import { and, asc, eq } from 'drizzle-orm';
import {
  fulfillmentNotes,
  salesInvoices,
  salesOrderLines,
  salesOrders,
  withTenantTx,
  type TallymaticDb,
} from '@tallymatic/db';
import { DomainError, NotFoundError, StateConflictError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { createCombinedInvoiceInTx } from './combined-invoice.service.js';

export async function convertSalesOrderToInvoice(
  db: TallymaticDb,
  params: {
    organizationId: string;
    orderId: string;
    invoiceDate: string;
    dueDate?: string;
    actorId?: string;
    idempotencyKey?: string;
  }
) {
  return withTenantTx(db, params.organizationId, async (tx) => {
    const { result } = await runIdempotentTx(tx, {
      organizationId: params.organizationId,
      scope: `POST:/api/sales/orders/${params.orderId}/invoice`,
      idempotencyKey: params.idempotencyKey,
      requestPayload: { orderId: params.orderId, invoiceDate: params.invoiceDate, dueDate: params.dueDate },
      statusCode: 201,
      execute: async () => {
        const [order] = await tx
          .select()
          .from(salesOrders)
          .where(and(eq(salesOrders.id, params.orderId), eq(salesOrders.organizationId, params.organizationId)))
          .for('update');

        if (!order || order.docType !== 'SO') {
          throw new NotFoundError('Sales order not found');
        }

        if (order.status === 'completed' || order.status === 'cancelled') {
          throw new StateConflictError(`Sales order ${order.docNumber} is already ${order.status}`, 'ORDER_ALREADY_INVOICED');
        }

        const [lines, [gdn]] = await Promise.all([
          tx
            .select()
            .from(salesOrderLines)
            .where(and(eq(salesOrderLines.orderId, order.id), eq(salesOrderLines.organizationId, params.organizationId)))
            .orderBy(asc(salesOrderLines.lineNo)),
          tx
            .select({ warehouseId: fulfillmentNotes.warehouseId })
            .from(fulfillmentNotes)
            .where(and(eq(fulfillmentNotes.sourceOrderId, order.id), eq(fulfillmentNotes.organizationId, params.organizationId)))
            .limit(1),
        ]);

        if (lines.length === 0) {
          throw new DomainError('Sales order has no line items to invoice', 400, 'EMPTY_ORDER');
        }

        const { invoice: inv } = await createCombinedInvoiceInTx(tx, {
          organizationId: params.organizationId,
          branchId: order.branchId ?? undefined,
          warehouseId: gdn?.warehouseId ?? undefined,
          customerId: order.customerId,
          salespersonId: order.salespersonId ?? undefined,
          invoiceDate: params.invoiceDate,
          dueDate: params.dueDate ?? order.dueDate ?? params.invoiceDate,
          notes: order.notes ?? `Invoiced from ${order.docNumber}`,
          actorId: params.actorId,
          lines: lines.map((l) => ({
            productId: l.productId,
            businessUnitId: l.businessUnitId,
            qty: Number(l.qtyOrdered),
            unitPriceMinor: l.unitPriceMinor.toString(),
            discountPct: l.discountBps / 100,
            taxRatePct: l.taxBps / 100,
          })),
        });

        await tx.update(salesInvoices).set({ sourceOrderId: order.id }).where(eq(salesInvoices.id, inv.id));

        for (const line of lines) {
          await tx
            .update(salesOrderLines)
            .set({ qtyInvoiced: line.qtyOrdered, qtyDispatched: line.qtyOrdered })
            .where(eq(salesOrderLines.id, line.id));
        }

        await tx.update(salesOrders).set({ status: 'completed' }).where(eq(salesOrders.id, order.id));
        await tx
          .update(fulfillmentNotes)
          .set({ status: 'invoiced', linkedInvoiceId: inv.id })
          .where(and(eq(fulfillmentNotes.sourceOrderId, order.id), eq(fulfillmentNotes.organizationId, params.organizationId)));

        return { invoiceId: inv.id, invoiceNumber: inv.invoiceNumber, orderNumber: order.docNumber };
      },
    });

    return result;
  });
}
