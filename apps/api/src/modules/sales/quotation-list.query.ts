import { and, desc, eq, gte, inArray, lte, or, sql } from 'drizzle-orm';
import {
  customers, salesInvoices, salesOrderLines, salesOrders,
  withTenantTx, type TezAccountDb,
} from '@tezaccount/db';
import { minorToNumber } from '@tezaccount/shared';
import { buildSearchTextTokenSql, escapeLikeToken } from '../../infra/pagination.helper.js';

export interface QuotationListOptions {
  limit?: number;
  offset?: number;
  q?: string;
  customerId?: string;
  customerIds?: string[];
  status?: 'all' | 'in_progress' | 'ordered' | 'invoiced' | 'rejected';
  dateFrom?: string;
  dateTo?: string;
}

export async function listSalesQuotations(db: TezAccountDb, organizationId: string, opts?: QuotationListOptions) {
  const limit = Math.min(Math.max(opts?.limit ?? 50, 1), 500);
  const offset = Math.max(opts?.offset ?? 0, 0);
  const q = (opts?.q ?? '').trim();

  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const clauses = [eq(salesOrders.organizationId, organizationId), eq(salesOrders.docType, 'SQ')];

      if (q) {
        const esc = `%${escapeLikeToken(q.toLowerCase())}%`;
        const custTok = buildSearchTextTokenSql(q, 'c.search_text');

        clauses.push(
          or(
            sql`LOWER(${salesOrders.docNumber}) LIKE ${esc} ESCAPE '\\'`,
            sql`LOWER(COALESCE(${salesOrders.reference}, '')) LIKE ${esc} ESCAPE '\\'`,
            sql`EXISTS (SELECT 1 FROM customers c WHERE c.id = ${salesOrders.customerId} AND c.organization_id = ${organizationId} AND ${custTok ?? sql`TRUE`})`
          ) ?? sql`TRUE`
        );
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

      const whereClause = and(...clauses);
      const [[countRow], quoteRows] = await Promise.all([
        tx.select({ cnt: sql<number>`COUNT(*)::int` }).from(salesOrders).where(whereClause),
        tx
          .select()
          .from(salesOrders)
          .where(whereClause)
          .orderBy(desc(salesOrders.docDate), desc(salesOrders.createdAt), desc(salesOrders.id))
          .limit(limit)
          .offset(offset),
      ]);

      const quoteIds = quoteRows.map((row) => row.id);
      const custIds = [...new Set(quoteRows.map((row) => row.customerId))];

      const [custRows, lineAggRows, invRows] = await Promise.all([
        custIds.length > 0
          ? tx.select().from(customers).where(and(eq(customers.organizationId, organizationId), inArray(customers.id, custIds)))
          : Promise.resolve([]),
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

      const custById = new Map(custRows.map((c) => [c.id, c]));
      const aggByQuote = new Map(lineAggRows.map((r) => [r.orderId, { lineCount: r.lineCount, totalQty: Number(r.totalQty) }]));
      const invByQuote = new Map(invRows.filter((i) => i.sourceOrderId).map((i) => [i.sourceOrderId as string, i]));

      return {
        totalQuotations: countRow?.cnt ?? quoteRows.length,
        quotations: quoteRows.map((row) => {
          const cust = custById.get(row.customerId);
          const agg = aggByQuote.get(row.id);
          const inv = invByQuote.get(row.id);

          return {
            id: row.id,
            docNumber: row.docNumber,
            reference: row.reference ?? '',
            customerId: row.customerId,
            customerName: cust?.businessName ?? 'Customer',
            customerAccountNo: cust?.accountNumber ?? '',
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
