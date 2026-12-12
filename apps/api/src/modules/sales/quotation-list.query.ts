import { and, desc, eq, gte, inArray, lte, or, sql } from 'drizzle-orm';
import {
  customers, salesInvoices, salesOrderLines, salesOrders,
  withTenantTx, type TezAccountDb,
} from '@tezaccount/db';
import { minorToNumber, type ListRanges } from '@tezaccount/shared';
import { listAmountRange, listDocumentReference, listNumberRange } from '../../infra/list-range.helper.js';
import { buildAllowlistedOrder, type SortDirection } from '../../infra/list-sort.helper.js';
import { escapeLikeToken } from '../../infra/pagination.helper.js';
import { partySearchSql } from '../masters/party-search.helper.js';

export interface QuotationListOptions extends ListRanges {
  limit?: number;
  offset?: number;
  q?: string;
  customerId?: string;
  customerIds?: string[];
  status?: 'all' | 'pending_approval' | 'awaiting_acceptance' | 'accepted' | 'review_rejected' | 'customer_declined' | 'in_progress' | 'ordered' | 'invoiced' | 'rejected';
  dateFrom?: string;
  dateTo?: string;
  mobile?: string;
  sortBy?: string;
  sortDir?: SortDirection;
}

export async function listSalesQuotations(db: TezAccountDb, organizationId: string, opts?: QuotationListOptions) {
  const limit = Math.min(Math.max(opts?.limit ?? 50, 1), 500);
  const offset = Math.max(opts?.offset ?? 0, 0);
  const q = (opts?.q ?? '').trim();
  const mobile = opts?.mobile?.trim();
  const customerJoin = and(eq(customers.id, salesOrders.customerId), eq(customers.organizationId, organizationId));
  const order = buildAllowlistedOrder({
    sortBy: opts?.sortBy,
    sortDir: opts?.sortDir,
    map: {
      date: salesOrders.docDate,
      number: sql`upper(${salesOrders.docNumber}) COLLATE "C"`,
      reference: salesOrders.reference,
      customer: customers.businessName,
      qty: sql`(SELECT COALESCE(SUM(qty_ordered), 0) FROM sales_order_lines
        WHERE organization_id = ${organizationId} AND order_id = ${salesOrders.id})`,
      total: salesOrders.totalMinor,
      status: salesOrders.status,
    },
    fallback: [desc(salesOrders.docDate), desc(salesOrders.createdAt), desc(salesOrders.id)],
    tieBreaker: salesOrders.id,
  });

  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const clauses = [eq(salesOrders.organizationId, organizationId), eq(salesOrders.docType, 'SQ')];

      if (q) {
        const esc = `%${escapeLikeToken(q.toLowerCase())}%`;

        clauses.push(
          or(
            sql`LOWER(${salesOrders.docNumber}) LIKE ${esc} ESCAPE '\\'`,
            sql`LOWER(COALESCE(${salesOrders.reference}, '')) LIKE ${esc} ESCAPE '\\'`,
            partySearchSql(customers, q)
          ) ?? sql`TRUE`
        );
      }

      if (mobile) {
        const digits = mobile.replace(/[^0-9]/g, '');

        clauses.push(digits
          ? sql`regexp_replace(${customers.mobile}, '[^0-9]', '', 'g') LIKE ${'%' + digits + '%'}`
          : sql`FALSE`);
      }

      if (opts?.customerId) {
        clauses.push(eq(salesOrders.customerId, opts.customerId));
      }

      if (opts?.customerIds && opts.customerIds.length > 0) {
        clauses.push(inArray(salesOrders.customerId, opts.customerIds));
      }

      if (opts?.status && opts.status !== 'all') {
        clauses.push(eq(salesOrders.status, opts.status));
      }

      if (opts?.dateFrom) {
        clauses.push(gte(salesOrders.docDate, opts.dateFrom));
      }

      if (opts?.dateTo) {
        clauses.push(lte(salesOrders.docDate, opts.dateTo));
      }

      const whereClause = and(
        ...clauses,
        listDocumentReference(salesOrders.reference, opts?.docNo),
        listAmountRange(salesOrders.totalMinor, opts?.minAmount, opts?.maxAmount),
        listNumberRange(salesOrders.docNumber, opts?.numberFrom, opts?.numberTo)
      );
      const [[countRow], quoteRows] = await Promise.all([
        tx.select({ cnt: sql<number>`COUNT(*)::int` }).from(salesOrders).innerJoin(customers, customerJoin).where(whereClause),
        tx
          .select({ row: salesOrders, customerName: customers.businessName, customerAccountNo: customers.accountNumber })
          .from(salesOrders)
          .innerJoin(customers, customerJoin)
          .where(whereClause)
          .orderBy(...order)
          .limit(limit)
          .offset(offset),
      ]);

      const quoteIds = quoteRows.map(({ row }) => row.id);
      const [lineAggRows, invRows] = await Promise.all([
        quoteIds.length > 0
          ? tx
              .select({
                orderId: salesOrderLines.orderId,
                lineCount: sql<number>`COUNT(*)::int`,
                totalQty: sql<string>`COALESCE(SUM(${salesOrderLines.qtyOrdered}), 0)`,
              })
              .from(salesOrderLines)
              .where(and(eq(salesOrderLines.organizationId, organizationId), inArray(salesOrderLines.orderId, quoteIds)))
              .groupBy(salesOrderLines.orderId)
          : Promise.resolve([]),
        quoteIds.length > 0
          ? tx
              .select({
                id: salesInvoices.id,
                invoiceNumber: salesInvoices.invoiceNumber,
                sourceOrderId: salesInvoices.sourceOrderId,
              })
              .from(salesInvoices)
              .where(
                and(
                  eq(salesInvoices.organizationId, organizationId),
                  inArray(salesInvoices.sourceOrderId, quoteIds),
                  sql`${salesInvoices.status} <> 'voided'`
                )
              )
          : Promise.resolve([]),
      ]);

      const aggByQuote = new Map(lineAggRows.map((r) => [r.orderId, { lineCount: r.lineCount, totalQty: Number(r.totalQty) }]));
      const invByQuote = new Map(invRows.filter((i) => i.sourceOrderId).map((i) => [i.sourceOrderId as string, i]));

      return {
        totalQuotations: countRow?.cnt ?? quoteRows.length,
        quotations: quoteRows.map(({ row, customerName, customerAccountNo }) => {
          const agg = aggByQuote.get(row.id);
          const inv = invByQuote.get(row.id);

          return {
            id: row.id,
            docNumber: row.docNumber,
            reference: row.reference ?? '',
            customerId: row.customerId,
            customerName,
            customerAccountNo,
            docDate: row.docDate,
            dueDate: row.dueDate ?? row.docDate,
            total: minorToNumber(row.totalMinor),
            totalQty: agg?.totalQty ?? 0,
            lineCount: agg?.lineCount ?? 0,
            status: row.status,
            version: row.version,
            notes: row.notes ?? '',
            convertedInvoiceId: inv?.id ?? null,
            convertedInvoiceNumber: inv?.invoiceNumber ?? null,
          };
        }),
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}
