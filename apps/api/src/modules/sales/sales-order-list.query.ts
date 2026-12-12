import { and, asc, desc, eq, gte, ilike, inArray, lte, ne, or, sql } from 'drizzle-orm';
import { canVoidDispatch, salesOrderActions, salesOrderMachine } from '@tezaccount/accounting-core';
import { customers, fulfillmentNotes, products, salesInvoices, salesOrderLines, salesOrders, warehouses, withTenantTx, type TezAccountDb } from '@tezaccount/db';
import { minorToDecimalString, minorToNumber, toMinor } from '@tezaccount/shared';
import { matchDispatchLine, storedLines } from './sales-dispatch-stock.js';
import { DomainError } from '../../infra/errors.js';
import { listAmountRange, listDocumentReference, listNumberRange } from '../../infra/list-range.helper.js';
import { buildAllowlistedOrder } from '../../infra/list-sort.helper.js';
import { escapeLikeToken, parseListPageQuery } from '../../infra/pagination.helper.js';
import { hasActorPermission, type AuthenticatedContext } from '../../infra/tenant-context.js';

const ORDER_STATUSES = [...salesOrderMachine.states, 'in_progress', 'cancelled'];

function orderFilters(organizationId: string, { documentStatus, ...query }: Record<string, string | undefined>) {
  const page = parseListPageQuery(query);
  const status = documentStatus && documentStatus !== 'all' ? documentStatus : undefined;

  if ((status && !ORDER_STATUSES.includes(status)) || (page.dateFrom && page.dateTo && page.dateFrom > page.dateTo)) {
    throw new DomainError('Invalid Sales Order filters', 400, 'INVALID_PAGINATION');
  }

  const tokens = page.q?.split(/\s+/).map(token => {
    const pattern = '%' + escapeLikeToken(token) + '%';

    return or(
      ilike(salesOrders.docNumber, pattern), ilike(salesOrders.reference, pattern), ilike(salesOrders.notes, pattern),
      ilike(customers.mobile, pattern), sql`${customers.searchText} LIKE ${pattern.toLowerCase()}`
    );
  }) ?? [];
  const where = and(
    eq(salesOrders.organizationId, organizationId),
    eq(salesOrders.docType, 'SO'),
    ...tokens,
    status ? eq(salesOrders.status, status) : undefined,
    page.customerId ? eq(salesOrders.customerId, page.customerId) : undefined,
    page.customerIds?.length ? inArray(salesOrders.customerId, page.customerIds) : undefined,
    page.dateFrom ? gte(salesOrders.docDate, page.dateFrom) : undefined,
    page.dateTo ? lte(salesOrders.docDate, page.dateTo) : undefined,
    listAmountRange(salesOrders.totalMinor, page.minAmount, page.maxAmount),
    listDocumentReference(salesOrders.reference, page.docNo),
    listNumberRange(salesOrders.docNumber, page.numberFrom, page.numberTo)
  );
  const sort = buildAllowlistedOrder({
    map: {
      number: salesOrders.docNumber, date: salesOrders.docDate, dueDate: salesOrders.dueDate,
      reference: salesOrders.reference, customer: customers.businessName, accountNumber: customers.accountNumber,
      status: salesOrders.status, total: salesOrders.totalMinor, createdAt: salesOrders.createdAt,
    },
    sortBy: page.sortBy, sortDir: page.sortDir,
    fallback: [desc(salesOrders.docDate), desc(salesOrders.createdAt), desc(salesOrders.id)],
    tieBreaker: salesOrders.id,
  });

  return { where, sort, limit: page.limit, offset: page.offset };
}

type Progress = Pick<typeof salesOrderLines.$inferSelect, 'qtyOrdered' | 'qtyDispatched' | 'qtyInvoiced'>;

function quantity(lines: Progress[], field: keyof Progress) {
  const units = lines.reduce((sum, line) => sum + toMinor(line[field], 4), 0n);

  return minorToDecimalString(units, 4).replace(/0+$/, '').replace(/\.$/, '');
}

export async function listSalesOrders(
  db: TezAccountDb,
  organizationId: string,
  raw: Record<string, string | undefined> = {},
  actor?: Pick<AuthenticatedContext, 'isOrgAdmin' | 'permissions'>
) {
  const { where, sort, limit, offset } = orderFilters(organizationId, raw);
  const join = and(eq(customers.organizationId, organizationId), eq(customers.id, salesOrders.customerId));
  const canDispatch = hasActorPermission(actor, 'gdn', 'add');
  const canInvoice = hasActorPermission(actor, 'sales_invoices', 'add');

  return withTenantTx(db, organizationId, async (tx) => {
    const query = tx.select({
      id: salesOrders.id, docNumber: salesOrders.docNumber, docDate: salesOrders.docDate, dueDate: salesOrders.dueDate,
      version: salesOrders.version, branchId: salesOrders.branchId,
      customerId: salesOrders.customerId, customerName: customers.businessName, accountNumber: customers.accountNumber,
      totalMinor: salesOrders.totalMinor, status: salesOrders.status, notes: salesOrders.notes, reference: salesOrders.reference,
    }).from(salesOrders).innerJoin(customers, join).where(where).orderBy(...sort).offset(offset);
    const rows = await (limit ? query.limit(limit) : query);
    const [summary] = await tx.select({
      count: sql<number>`count(*)::int`, total: sql<string>`coalesce(sum(${salesOrders.totalMinor}), 0)::text`,
    }).from(salesOrders).innerJoin(customers, join).where(where);
    const [quotes] = hasActorPermission(actor, 'sales_quotations', 'view') ? await tx
      .select({ count: sql<number>`count(*)::int` }).from(salesOrders)
      .where(and(eq(salesOrders.organizationId, organizationId), eq(salesOrders.docType, 'SQ'))) : [];
    const ids = rows.map(row => row.id);
    const lines = ids.length ? await tx.select({
      id: salesOrderLines.id, productId: products.id, code: products.code, name: products.name,
      orderId: salesOrderLines.orderId, qtyOrdered: salesOrderLines.qtyOrdered,
      qtyDispatched: salesOrderLines.qtyDispatched, qtyInvoiced: salesOrderLines.qtyInvoiced,
    }).from(salesOrderLines)
      .innerJoin(products, and(eq(products.organizationId, organizationId), eq(products.id, salesOrderLines.productId)))
      .where(and(eq(salesOrderLines.organizationId, organizationId), inArray(salesOrderLines.orderId, ids)))
      .orderBy(asc(salesOrderLines.lineNo)) : [];
    const progress = new Map<string, typeof lines>();

    for (const line of lines) {
      const group = progress.get(line.orderId) ?? [];

      group.push(line);
      progress.set(line.orderId, group);
    }

    const options = canDispatch ? await tx.select({ id: warehouses.id, name: warehouses.name, branchId: warehouses.branchId })
      .from(warehouses).where(and(
        eq(warehouses.organizationId, organizationId), eq(warehouses.status, 'active'), ne(warehouses.warehouseType, 'quarantine_claim')
      )).orderBy(asc(warehouses.name)) : [];
    const dispatches = ids.length && hasActorPermission(actor, 'gdn', 'view') ? await tx.select({
      id: fulfillmentNotes.id, docNumber: fulfillmentNotes.docNumber, docDate: fulfillmentNotes.docDate,
      customerName: customers.businessName, status: fulfillmentNotes.status, linesJson: fulfillmentNotes.linesJson,
      orderId: fulfillmentNotes.sourceOrderId, notes: fulfillmentNotes.notes, warehouse: warehouses.name, voidDate: fulfillmentNotes.dispatchVoidedOn,
      invoiceNumber: hasActorPermission(actor, 'sales_invoices', 'view') ? salesInvoices.invoiceNumber : sql<null>`null`,
    }).from(fulfillmentNotes)
      .innerJoin(customers, and(eq(customers.id, fulfillmentNotes.partyId), eq(customers.organizationId, organizationId)))
      .leftJoin(warehouses, and(eq(warehouses.id, fulfillmentNotes.warehouseId), eq(warehouses.organizationId, organizationId)))
      .leftJoin(salesInvoices, and(eq(salesInvoices.id, fulfillmentNotes.linkedInvoiceId), eq(salesInvoices.organizationId, organizationId)))
      .where(and(
        eq(fulfillmentNotes.organizationId, organizationId), eq(fulfillmentNotes.docType, 'GDN'),
        eq(fulfillmentNotes.partyType, 'customer'), inArray(fulfillmentNotes.sourceOrderId, ids)
      )).orderBy(desc(fulfillmentNotes.docDate), desc(fulfillmentNotes.id)) : [];

    const byId = new Map(rows.map(row => [row.id, row]));

    return {
      totalOrders: summary?.count ?? 0,
      totalMinor: summary?.total ?? '0',
      totalQuotations: quotes?.count,
      canCreateOrder: hasActorPermission(actor, 'sales_orders', 'add'),
      canCreateQuote: hasActorPermission(actor, 'sales_quotations', 'add'),
      warehouses: options,
      dispatches: dispatches.map(({ linesJson, ...note }) => {
        const orderId = note.orderId ?? '';
        const source = byId.get(orderId);
        const items = progress.get(orderId) ?? [];

        return {
          ...note, orderNumber: source?.docNumber,
          quantities: (storedLines.safeParse(linesJson).data ?? []).flatMap(line => {
            const item = matchDispatchLine(items, line);

            return item ? [{ code: item.code, name: item.name, qty: String(line.qty) }] : [];
          }),
          canVoid: hasActorPermission(actor, 'gdn', 'void') && note.status === 'dispatched' && canVoidDispatch(source?.status ?? '', items),
        };
      }),
      orders: rows.map(order => {
        const items = progress.get(order.id) ?? [];
        const actions = salesOrderActions(order.status, items);

        return {
          version: order.version, branchId: order.branchId,
          items: items.map(item => ({
            id: item.id, code: item.code, name: item.name, qty: quantity([item], 'qtyOrdered'),
            remaining: minorToDecimalString(toMinor(item.qtyOrdered, 4) - toMinor(item.qtyDispatched, 4), 4)
              .replace(/0+$/, '').replace(/\.$/, ''),
          })),
          id: order.id, docNumber: order.docNumber, docDate: order.docDate, dueDate: order.dueDate,
          customerId: order.customerId, customerName: order.customerName, accountNumber: order.accountNumber,
          total: minorToNumber(order.totalMinor), totalMinor: order.totalMinor.toString(),
          status: order.status, notes: order.notes, reference: order.reference,
          ordered: quantity(items, 'qtyOrdered'), dispatched: quantity(items, 'qtyDispatched'), invoiced: quantity(items, 'qtyInvoiced'),
          actions: { canDispatch: canDispatch && actions.canDispatch, canInvoice: canInvoice && actions.canInvoice },
        };
      }),
    };
  }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
}
