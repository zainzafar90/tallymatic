import { toMinor } from '@tezaccount/shared';
import { and, asc, eq, inArray } from 'drizzle-orm';
import {
  auditLogs, costLayerConsumptions, fulfillmentNotes, salesInvoices,
  salesOrderLines, salesOrders, withTenantTx, type TezAccountDb,
} from '@tezaccount/db';
import { NotFoundError, StateConflictError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { lockShipmentsTx, orderPortion } from './sales-order-quantities.js';
import { assertOrderReopenedTx } from './sales-order-progress.js';
import { createCombinedInvoiceInTx } from './combined-invoice.service.js';
import { assertBaseCurrencySalesDocTx, loadActorInvoicePolicyTx, type InvoicePriceActor } from './invoice-guard.helper.js';
import { loadDispatchStockTx } from './sales-dispatch-stock.js';

export async function convertSalesOrderToInvoice(
  db: TezAccountDb,
  params: InvoicePriceActor & {
    organizationId: string;
    orderId: string;
    expectedVersion?: number;
    dispatchId?: string;
    invoiceDate: string;
    dueDate?: string;
    idempotencyKey?: string;
  }
) {
  return withTenantTx(db, params.organizationId, async (tx) => {
    const { result } = await runIdempotentTx(tx, {
      organizationId: params.organizationId,
      scope: 'POST:/api/sales/orders/invoice',
      idempotencyKey: params.idempotencyKey,
      requestPayload: { orderId: params.orderId, invoiceDate: params.invoiceDate, dueDate: params.dueDate, dispatchId: params.dispatchId, expectedVersion: params.expectedVersion },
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

        const original = await tx.select().from(salesOrderLines)
          .where(and(eq(salesOrderLines.orderId, order.id), eq(salesOrderLines.organizationId, params.organizationId)))
          .orderBy(asc(salesOrderLines.lineNo)).for('update');
        const { notes, quantities, priorBills } = await lockShipmentsTx(tx, order, original);
        const pending = notes.filter(note => note.status === 'dispatched');
        const openGdns = pending.filter(note => !params.dispatchId || note.id === params.dispatchId.toLowerCase());

        if (!openGdns.length && (order.status !== 'approved' || params.dispatchId)) {
          throw new StateConflictError('No matching uninvoiced dispatch', 'ORDER_DISPATCH_CONFLICT');
        }

        if (params.expectedVersion === undefined && (params.dispatchId || pending.length > 1 ||
          order.status === 'partially_dispatched' || order.status === 'partially_invoiced')) {
          throw new StateConflictError('Refresh the Sales Order before invoicing.', 'ORDER_CHANGED');
        }

        if (openGdns.some(note => note.warehouseId !== openGdns[0]?.warehouseId)) {
          throw new StateConflictError('Invoice Goods Dispatch Notes from different warehouses separately.', 'GDN_WAREHOUSE_MISMATCH');
        }

        const units = openGdns.length ? quantities(openGdns) : new Map(original.map(line => [line.id, toMinor(line.qtyOrdered, 4)]));
        const { selected: lines, save } = orderPortion(order, original, 'invoice', units, priorBills);

        if ((params.dueDate && params.dueDate < params.invoiceDate) || params.invoiceDate < order.docDate || openGdns.some(note => note.docDate > params.invoiceDate)) {
          throw new StateConflictError('Check the order, dispatch, invoice and due dates.', 'INVALID_ORDER_INVOICE_DATE');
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
          dueDate: params.dueDate ?? (order.dueDate && order.dueDate >= params.invoiceDate ? order.dueDate : undefined),
          reference: order.reference || order.docNumber,
          notes: order.notes ?? undefined,
          actorId: params.actorId, isOrgAdmin: params.isOrgAdmin, permissions: params.permissions,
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

        await save(tx);

        if (openGdns.length > 0) {
          await tx.update(fulfillmentNotes).set({ status: 'invoiced', linkedInvoiceId: inv.id })
            .where(and(eq(fulfillmentNotes.organizationId, params.organizationId), inArray(fulfillmentNotes.id, openGdns.map((g) => g.id))));
        }

        await tx.update(salesInvoices).set({ sourceOrderId: order.id, sourceDispatchId: openGdns[0]?.id })
          .where(and(eq(salesInvoices.organizationId, params.organizationId), eq(salesInvoices.id, inv.id)));

        return { invoiceId: inv.id, invoiceNumber: inv.invoiceNumber, orderNumber: order.docNumber };
      },
    });

    return result;
  });
}
