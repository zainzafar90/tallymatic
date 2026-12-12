import { advanceSalesOrder } from '@tezaccount/accounting-core';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import {
  auditLogs, costLayerConsumptions, fulfillmentNotes, salesInvoices,
  salesOrderLines, salesOrders, withTenantTx, type TezAccountDb,
} from '@tezaccount/db';
import { NotFoundError, StateConflictError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { assertOrderReopenedTx, recordSalesOrderProgressTx } from './sales-order-progress.js';
import { createCombinedInvoiceInTx } from './combined-invoice.service.js';
import { assertBaseCurrencySalesDocTx, loadActorInvoicePolicyTx } from './invoice-guard.helper.js';
import { loadDispatchStockTx } from './sales-dispatch-stock.js';

export async function convertSalesOrderToInvoice(
  db: TezAccountDb,
  params: {
    organizationId: string;
    orderId: string;
    expectedVersion?: number;
    invoiceDate: string;
    dueDate?: string;
    actorId?: string;
    idempotencyKey?: string;
  }
) {
  return withTenantTx(db, params.organizationId, async (tx) => {
    const { result } = await runIdempotentTx(tx, {
      organizationId: params.organizationId,
      scope: 'POST:/api/sales/orders/invoice',
      idempotencyKey: params.idempotencyKey,
      requestPayload: { orderId: params.orderId, invoiceDate: params.invoiceDate, dueDate: params.dueDate, expectedVersion: params.expectedVersion },
      statusCode: 201,
      execute: async () => {
        const [order] = await tx.select().from(salesOrders)
          .where(and(eq(salesOrders.id, params.orderId), eq(salesOrders.organizationId, params.organizationId))).for('update');

        if (!order || order.docType !== 'SO') {
          throw new NotFoundError('Sales order not found');
        }

        if (params.expectedVersion !== undefined && params.expectedVersion !== order.version) {
          throw new StateConflictError('Sales Order changed. Refresh before invoicing.', 'ORDER_CHANGED');
        }

        await assertBaseCurrencySalesDocTx(tx, params.organizationId, order.currencyCode);
        await assertOrderReopenedTx(tx, order, params.invoiceDate);

        const [lines, openGdns] = await Promise.all([
          tx.select().from(salesOrderLines)
            .where(and(eq(salesOrderLines.orderId, order.id), eq(salesOrderLines.organizationId, params.organizationId)))
            .orderBy(asc(salesOrderLines.lineNo)).for('update'),
          tx.select().from(fulfillmentNotes)
            .where(and(
              eq(fulfillmentNotes.sourceOrderId, order.id),
              eq(fulfillmentNotes.organizationId, params.organizationId),
              eq(fulfillmentNotes.docType, 'GDN'),
              eq(fulfillmentNotes.status, 'dispatched'),
              isNull(fulfillmentNotes.linkedInvoiceId)
            )).orderBy(asc(fulfillmentNotes.id)).for('update'),
        ]);

        const next = advanceSalesOrder(order.status, 'INVOICE', lines);

        if ((order.status === 'dispatched') !== (openGdns.length > 0)) {
          throw new StateConflictError('Sales Order and dispatch records disagree', 'ORDER_DISPATCH_CONFLICT');
        }

        if (params.invoiceDate < order.docDate || openGdns.some(note => note.docDate > params.invoiceDate)) {
          throw new StateConflictError('The invoice date cannot precede the order or dispatch date', 'INVALID_ORDER_INVOICE_DATE');
        }

        const auditEntityType = order.sourceQuoteId ? 'sales_quotation' : 'sales_order';
        const [orderAudit] = await tx
          .select({ actorId: auditLogs.actorId, diffJson: auditLogs.diffJson })
          .from(auditLogs)
          .where(and(
            eq(auditLogs.organizationId, params.organizationId),
            eq(auditLogs.entityType, auditEntityType),
            eq(auditLogs.entityId, order.sourceQuoteId ?? order.id),
            inArray(auditLogs.eventType, ['create', 'post'])
          ))
          .orderBy(asc(auditLogs.createdAt))
          .limit(1);
        const creatorPolicy = await loadActorInvoicePolicyTx(tx, params.organizationId, orderAudit?.actorId ?? undefined);
        const diffValidated = (orderAudit?.diffJson as Record<string, unknown> | null)?.priceValidated === true;
        const orderPriceApproved = Boolean(
          diffValidated || (creatorPolicy && (creatorPolicy.isOrgAdmin || (!creatorPolicy.fixedSaleRate && !creatorPolicy.fixedDiscount)))
        );
        const preConsumedByOrderLine = await loadDispatchStockTx(tx, order, lines, openGdns);
        const { invoice: inv, insertedLines, preparedLines } = await createCombinedInvoiceInTx(tx, {
          organizationId: params.organizationId,
          branchId: order.branchId ?? undefined,
          warehouseId: openGdns[0]?.warehouseId ?? undefined,
          customerId: order.customerId,
          salespersonId: order.salespersonId ?? undefined,
          invoiceDate: params.invoiceDate,
          dueDate: params.dueDate ?? order.dueDate ?? params.invoiceDate,
          reference: order.reference || order.docNumber,
          notes: order.notes ?? undefined,
          actorId: params.actorId,
          skipZeroCreditLimitBlock: openGdns.length > 0,
          skipPriceDiscountGuard: orderPriceApproved,
          lines: lines.map((l) => ({
            productId: l.productId,
            businessUnitId: l.businessUnitId,
            qty: Number(l.qtyOrdered),
            unitPriceMinor: l.unitPriceMinor.toString(),
            discountPct: l.discountBps / 100,
            taxRatePct: l.taxBps / 100,
            preConsumed: preConsumedByOrderLine.get(l.id),
          })),
        });

        if (openGdns.length > 0) {
          for (let i = 0; i < lines.length; i++) {
            const pre = preConsumedByOrderLine.get(lines[i]?.id ?? '');
            const invLine = insertedLines[i];
            const prepLine = preparedLines[i];
            const cIds = pre?.consumptionIds ?? [];

            if (invLine && cIds.length > 0) {
              for (let sIdx = 0; sIdx < cIds.length; sIdx++) {
                const cid = cIds[sIdx];
                const snap = prepLine?.splitWarranties[sIdx];

                if (!cid) {
                  continue;
                }

                await tx.update(costLayerConsumptions)
                  .set({
                    invoiceLineId: invLine.id,
                    journalEntryId: inv.journalEntryId,
                    allocationSeq: sIdx,
                    warrantySnapshotCaptured: Boolean(snap),
                    claimExpiresAt: snap ? snap.claimExpiresAt : invLine.claimExpiresAt,
                    lotSupplierWarrantyUntil: snap ? snap.lotSupplierWarrantyUntil : invLine.lotSupplierWarrantyUntil,
                  })
                  .where(and(eq(costLayerConsumptions.organizationId, params.organizationId), eq(costLayerConsumptions.id, cid)));
              }
            }
          }
        }

        await tx.update(salesInvoices).set({ sourceOrderId: order.id }).where(eq(salesInvoices.id, inv.id));

        for (const line of lines) {
          await tx.update(salesOrderLines).set({ qtyInvoiced: line.qtyOrdered, qtyDispatched: line.qtyOrdered })
            .where(eq(salesOrderLines.id, line.id));
        }

        await recordSalesOrderProgressTx(tx, order, next);

        if (openGdns.length > 0) {
          await tx.update(fulfillmentNotes).set({ status: 'invoiced', linkedInvoiceId: inv.id })
            .where(and(eq(fulfillmentNotes.organizationId, params.organizationId), inArray(fulfillmentNotes.id, openGdns.map((g) => g.id))));
        }

        return { invoiceId: inv.id, invoiceNumber: inv.invoiceNumber, orderNumber: order.docNumber };
      },
    });

    return result;
  });
}
