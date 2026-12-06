import { and, asc, eq } from 'drizzle-orm';
import {
  auditLogs,
  fulfillmentNotes,
  salesOrderLines,
  salesOrders,
  warehouses,
  withTenantTx,
  type TallymaticDb,
} from '@tallymatic/db';
import { minorToNumber } from '@tallymatic/shared';
import { DomainError, NotFoundError, StateConflictError } from '../../infra/errors.js';
import { resolveTenantDefaultsTx } from '../../infra/tenant-context.js';
import { nextDocumentNumberTx } from '../ledger/document-sequence.js';

export { convertSalesOrderToInvoice } from './sales-order-invoice.service.js';

export async function convertQuoteToSalesOrder(
  db: TallymaticDb,
  params: { organizationId: string; quoteId: string; actorId?: string }
) {
  return withTenantTx(db, params.organizationId, async (tx) => {
    const [quote] = await tx
      .select()
      .from(salesOrders)
      .where(and(eq(salesOrders.id, params.quoteId), eq(salesOrders.organizationId, params.organizationId)))
      .for('update');

    if (!quote || quote.docType !== 'SQ') {
      throw new NotFoundError('Sales quotation not found');
    }

    if (quote.status === 'ordered' || quote.status === 'cancelled') {
      throw new StateConflictError(`Quotation ${quote.docNumber} is already ${quote.status}`, 'QUOTE_ALREADY_CONVERTED');
    }

    const qLines = await tx
      .select()
      .from(salesOrderLines)
      .where(and(eq(salesOrderLines.orderId, quote.id), eq(salesOrderLines.organizationId, params.organizationId)))
      .orderBy(asc(salesOrderLines.lineNo));

    if (qLines.length === 0) {
      throw new DomainError('Quotation has no line items to convert', 400, 'EMPTY_QUOTE');
    }

    const defaults = await resolveTenantDefaultsTx(tx, params.organizationId);
    const branchId = quote.branchId ?? defaults.branchId;
    const soNumber = await nextDocumentNumberTx(tx, params.organizationId, branchId, 'SO');
    const [so] = await tx
      .insert(salesOrders)
      .values({
        organizationId: params.organizationId, branchId, docType: 'SO', docNumber: soNumber,
        sourceQuoteId: quote.id, customerId: quote.customerId, salespersonId: quote.salespersonId,
        docDate: quote.docDate, dueDate: quote.dueDate, currencyCode: quote.currencyCode,
        exchangeRate: quote.exchangeRate, totalMinor: quote.totalMinor, status: 'approved', notes: quote.notes,
      })
      .returning();

    if (!so) {
      throw new DomainError('Failed to create linked sales order', 500, 'SO_CREATE_FAILED');
    }

    await tx.insert(salesOrderLines).values(
      qLines.map((l) => ({
        organizationId: params.organizationId, orderId: so.id, lineNo: l.lineNo,
        productId: l.productId, businessUnitId: l.businessUnitId, qtyOrdered: l.qtyOrdered,
        unitPriceMinor: l.unitPriceMinor, discountBps: l.discountBps, taxBps: l.taxBps, lineTotalMinor: l.lineTotalMinor,
      }))
    );
    await tx.update(salesOrders).set({ status: 'ordered' }).where(eq(salesOrders.id, quote.id));
    await tx.insert(auditLogs).values({
      organizationId: params.organizationId, actorId: params.actorId, eventType: 'convert',
      entityType: 'sales_quotation', entityId: quote.id, diffJson: { from: quote.docNumber, toOrder: soNumber },
    });

    return { order: { id: so.id, docNumber: soNumber, sourceQuoteNumber: quote.docNumber, total: minorToNumber(so.totalMinor), status: so.status } };
  });
}

export async function dispatchSalesOrderGdn(
  db: TallymaticDb,
  params: { organizationId: string; orderId: string; docDate: string; warehouseId?: string; notes?: string; actorId?: string }
) {
  return withTenantTx(db, params.organizationId, async (tx) => {
    const [order] = await tx
      .select()
      .from(salesOrders)
      .where(and(eq(salesOrders.id, params.orderId), eq(salesOrders.organizationId, params.organizationId)))
      .for('update');

    if (!order || order.docType !== 'SO') {
      throw new NotFoundError('Sales order not found');
    }

    if (order.status === 'cancelled' || order.status === 'completed') {
      throw new StateConflictError(`Cannot dispatch order in status ${order.status}`, 'ORDER_TERMINAL');
    }

    if (params.docDate < order.docDate) {
      throw new DomainError('Dispatch date cannot precede sales order date', 400, 'INVALID_DISPATCH_DATE');
    }

    const lines = await tx
      .select()
      .from(salesOrderLines)
      .where(and(eq(salesOrderLines.orderId, order.id), eq(salesOrderLines.organizationId, params.organizationId)))
      .orderBy(asc(salesOrderLines.lineNo));
    const openLines = lines.filter((l) => Number(l.qtyOrdered) > Number(l.qtyDispatched));

    if (openLines.length === 0) {
      throw new StateConflictError('All lines on this sales order are already dispatched', 'ALREADY_DISPATCHED');
    }

    const defaults = await resolveTenantDefaultsTx(tx, params.organizationId);
    let warehouseId = defaults.mainWarehouseId;

    if (params.warehouseId) {
      const [wh] = await tx.select({ id: warehouses.id }).from(warehouses).where(and(eq(warehouses.id, params.warehouseId), eq(warehouses.organizationId, params.organizationId))).limit(1);

      if (!wh) {
        throw new NotFoundError('Warehouse not found');
      }

      warehouseId = wh.id;
    }

    const gdnNumber = await nextDocumentNumberTx(tx, params.organizationId, order.branchId ?? defaults.branchId, 'GDN');
    const [gdn] = await tx
      .insert(fulfillmentNotes)
      .values({
        organizationId: params.organizationId, branchId: order.branchId ?? defaults.branchId, docType: 'GDN',
        docNumber: gdnNumber, sourceOrderId: order.id, partyType: 'customer', partyId: order.customerId,
        warehouseId, docDate: params.docDate, status: 'dispatched',
        linesJson: openLines.map((l) => ({ productId: l.productId, qty: Number(l.qtyOrdered) - Number(l.qtyDispatched) })),
        notes: params.notes ?? `Dispatch for ${order.docNumber}`,
      })
      .returning();

    for (const line of openLines) {
      await tx.update(salesOrderLines).set({ qtyDispatched: line.qtyOrdered }).where(eq(salesOrderLines.id, line.id));
    }

    await tx.update(salesOrders).set({ status: 'dispatched' }).where(eq(salesOrders.id, order.id));
    await tx.insert(auditLogs).values({
      organizationId: params.organizationId,
      actorId: params.actorId,
      eventType: 'dispatch',
      entityType: 'fulfillment_note',
      entityId: gdn?.id,
      diffJson: { gdnNumber, orderNumber: order.docNumber, warehouseId },
    });

    return { dispatch: { id: gdn?.id ?? '', docNumber: gdnNumber, orderNumber: order.docNumber, status: 'dispatched' } };
  });
}
