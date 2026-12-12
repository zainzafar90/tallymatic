import type { InvoicePriceActor } from './invoice-guard.helper.js';
import { salesOrderActions } from '@tezaccount/accounting-core';
import { asc, desc, eq } from 'drizzle-orm';
import {
  businessUnits,
  customers,
  employees,
  fulfillmentNotes,
  products,
  salesInvoices,
  salesOrderLines,
  salesOrders,
  warehouses,
  withTenantTx,
  type TezAccountDb,
} from '@tezaccount/db';
import { minorToNumber, type CreateSalesPipelineDocInput } from '@tezaccount/shared';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { createSalesPipelineDocTx } from './sales-pipeline-create.helper.js';

export async function getSalesPipelineOverview(
  db: TezAccountDb,
  organizationId: string,
  actor?: { isOrgAdmin?: boolean; permissions?: Record<string, string[]> }
) {
  const canView = (keys: string[]) => {
    if (!actor || actor.isOrgAdmin || actor.permissions === undefined) {
      return true;
    }

    return keys.some((k) => (actor.permissions?.[k] ?? []).includes('view'));
  };
  const showQuotes = canView(['sales_quotations']);
  const showOrders = canView(['sales_orders']);
  const showGdn = canView(['gdn']);
  const showSi = canView(['sales_invoices']);
  const showSc = canView(['sales_credits']);
  const showInvoices = showSi || showSc;

  return withTenantTx(db, organizationId, async (tx) => {
    const [orderRows, lineRows, noteRows, invRows, custRows, prodRows, unitRows, empRows, whRows] = await Promise.all([
      showQuotes || showOrders ? tx.select().from(salesOrders).orderBy(desc(salesOrders.docDate), desc(salesOrders.createdAt)) : Promise.resolve([]),
      showQuotes || showOrders ? tx.select().from(salesOrderLines).orderBy(asc(salesOrderLines.lineNo)) : Promise.resolve([]),
      showGdn ? tx.select().from(fulfillmentNotes).where(eq(fulfillmentNotes.docType, 'GDN')).orderBy(desc(fulfillmentNotes.docDate)) : Promise.resolve([]),
      showInvoices ? tx.select().from(salesInvoices).orderBy(desc(salesInvoices.invoiceDate), desc(salesInvoices.createdAt)) : Promise.resolve([]),
      tx.select().from(customers).orderBy(asc(customers.businessName)),
      tx.select().from(products).orderBy(asc(products.code)),
      tx.select().from(businessUnits).orderBy(asc(businessUnits.priorityRank)),
      tx.select().from(employees).orderBy(asc(employees.code)),
      tx.select().from(warehouses).orderBy(asc(warehouses.code)),
    ]);
    const custById = new Map(custRows.map((c) => [c.id, c.businessName]));
    const prodById = new Map(prodRows.map((p) => [p.id, p]));
    const linesByOrder = new Map<string, typeof lineRows>();

    for (const line of lineRows) {
      const list = linesByOrder.get(line.orderId) ?? [];

      list.push(line);
      linesByOrder.set(line.orderId, list);
    }

    const mappedOrders = orderRows.map((o) => {
      const oLines = linesByOrder.get(o.id) ?? [];

      return {
        id: o.id,
        docType: o.docType,
        docNumber: o.docNumber,
        reference: o.reference ?? '',
        sourceQuoteId: o.sourceQuoteId,
        customerId: o.customerId,
        customerName: custById.get(o.customerId) ?? 'Customer',
        docDate: o.docDate,
        dueDate: o.dueDate,
        total: minorToNumber(o.totalMinor),
        status: o.status,
        actions: o.docType === 'SO' ? salesOrderActions(o.status, oLines) : undefined,
        version: o.version,
        notes: o.notes,
        lines: oLines.map((l) => ({
          id: l.id,
          productId: l.productId,
          productName: prodById.get(l.productId)?.name ?? 'Item',
          qtyOrdered: Number(l.qtyOrdered),
          qtyDispatched: Number(l.qtyDispatched),
          qtyInvoiced: Number(l.qtyInvoiced),
          unitPrice: minorToNumber(l.unitPriceMinor),
          discountPct: l.discountBps / 100,
          taxPct: l.taxBps / 100,
          lineTotal: minorToNumber(l.lineTotalMinor),
        })),
      };
    });

    return {
      quotes: showQuotes ? mappedOrders.filter((o) => o.docType === 'SQ') : [],
      orders: showOrders ? mappedOrders.filter((o) => o.docType === 'SO') : [],
      dispatches: noteRows.map((n) => ({
        id: n.id,
        docNumber: n.docNumber,
        docDate: n.docDate,
        customerName: custById.get(n.partyId) ?? 'Customer',
        status: n.status,
        linkedInvoiceId: n.linkedInvoiceId,
        notes: n.notes,
      })),
      invoices: invRows
        .filter((i) => (i.docType === 'SC' ? showSc : showSi))
        .slice(0, 40)
        .map((i) => ({
        id: i.id,
        docType: i.docType,
        invoiceNumber: i.invoiceNumber,
        customerId: i.customerId,
        customerName: custById.get(i.customerId) ?? 'Customer',
        invoiceDate: i.invoiceDate,
        dueDate: i.dueDate,
        total: minorToNumber(i.totalMinor),
        balanceDue: minorToNumber(i.balanceDueMinor),
        status: i.status,
      })),
      customers: custRows.map((c) => ({ id: c.id, name: c.businessName, discountPct: c.defaultDiscountBps / 100 })),
      products: prodRows.map((p) => ({ id: p.id, code: p.code, name: p.name, salePrice: minorToNumber(p.salePriceMinor), businessUnitId: p.defaultBusinessUnitId })),
      businessUnits: unitRows.map((u) => ({ id: u.id, code: u.code, name: u.name })),
      employees: empRows.map((e) => ({ id: e.id, code: e.code, name: e.name, commissionEligible: e.commissionEligible })),
      warehouses: whRows.map((w) => ({ id: w.id, code: w.code, name: w.name })),
    };
  });
}

export async function createSalesPipelineDoc(
  db: TezAccountDb,
  input: CreateSalesPipelineDocInput & InvoicePriceActor & { organizationId: string; idempotencyKey?: string }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const { organizationId, actorId, isOrgAdmin, permissions, idempotencyKey, ...payload } = input;
    const { result, replayed } = await runIdempotentTx(tx, {
      organizationId,
      scope: `POST:/api/sales/pipeline:${payload.docType}`,
      idempotencyKey,
      requestPayload: payload,
      statusCode: 201,
      execute: () => createSalesPipelineDocTx(tx, { ...payload, organizationId, actorId, isOrgAdmin, permissions }),
    });

    return { document: result, replayed };
  });
}
