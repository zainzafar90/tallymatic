import { and, desc, eq, gte, inArray, lte, or, sql, type SQL } from 'drizzle-orm';
import { salesInvoices } from '@tezaccount/db';
import { buildAllowlistedOrder, type SortDirection } from '../../infra/list-sort.helper.js';
import { buildSearchTextTokenSql, escapeLikeToken } from '../../infra/pagination.helper.js';

export interface SalesInvoiceFilterOpts {
  q?: string;
  docType?: 'SI' | 'SC';
  statusFilter?: 'all' | 'open' | 'paid';
  customerId?: string;
  customerIds?: string[];
  dateFrom?: string;
  dateTo?: string;
  sortBy?: string;
  sortDir?: SortDirection;
}

export function buildSalesInvoicesWhere(
  organizationId: string,
  allowedDocTypes: Array<'SI' | 'SC'>,
  opts?: SalesInvoiceFilterOpts
): SQL | undefined {
  const clauses: SQL[] = [eq(salesInvoices.organizationId, organizationId)];
  const q = (opts?.q ?? '').trim();

  if (allowedDocTypes.length === 0) {
    clauses.push(sql`FALSE`);
  } else if (allowedDocTypes.length === 1) {
    clauses.push(eq(salesInvoices.docType, allowedDocTypes[0] ?? 'SI'));
  }

  if (q) {
    const esc = `%${escapeLikeToken(q.toLowerCase())}%`;
    const custTok = buildSearchTextTokenSql(q, 'c.search_text');

    clauses.push(
      or(
        sql`LOWER(${salesInvoices.invoiceNumber}) LIKE ${esc} ESCAPE '\\'`,
        sql`LOWER(COALESCE(${salesInvoices.reference}, '')) LIKE ${esc} ESCAPE '\\'`,
        sql`LOWER(COALESCE(${salesInvoices.notes}, '')) LIKE ${esc} ESCAPE '\\'`,
        sql`EXISTS (SELECT 1 FROM customers c WHERE c.id = ${salesInvoices.customerId} AND c.organization_id = ${organizationId} AND ${custTok ?? sql`TRUE`})`
      ) ?? sql`TRUE`
    );
  }

  if (opts?.docType) {
    clauses.push(eq(salesInvoices.docType, opts.docType));
  }

  if (opts?.customerId) {
    clauses.push(eq(salesInvoices.customerId, opts.customerId));
  }

  if (opts?.customerIds && opts.customerIds.length > 0) {
    clauses.push(inArray(salesInvoices.customerId, opts.customerIds));
  }

  if (opts?.dateFrom) {
    clauses.push(gte(salesInvoices.invoiceDate, opts.dateFrom));
  }

  if (opts?.dateTo) {
    clauses.push(lte(salesInvoices.invoiceDate, opts.dateTo));
  }

  if (opts?.statusFilter === 'open') {
    clauses.push(sql`${salesInvoices.balanceDueMinor} > 0 AND ${salesInvoices.status} <> 'voided'`);
  } else if (opts?.statusFilter === 'paid') {
    clauses.push(sql`${salesInvoices.balanceDueMinor} <= 0 AND ${salesInvoices.status} <> 'voided'`);
  }

  return and(...clauses);
}

export function buildSalesInvoicesOrder(
  organizationId: string,
  sortBy?: string,
  sortDir?: SortDirection
): SQL[] {
  const customerNameSql = sql`(SELECT c.business_name FROM customers c WHERE c.id = ${salesInvoices.customerId} AND c.organization_id = ${organizationId})`;

  return buildAllowlistedOrder({
    map: {
      date: salesInvoices.invoiceDate,
      dueDate: salesInvoices.dueDate,
      number: salesInvoices.invoiceNumber,
      total: salesInvoices.totalMinor,
      balanceDue: salesInvoices.balanceDueMinor,
      status: salesInvoices.status,
      customer: customerNameSql,
    },
    sortBy,
    sortDir,
    fallback: [desc(salesInvoices.invoiceDate), desc(salesInvoices.createdAt), desc(salesInvoices.id)],
    tieBreaker: salesInvoices.id,
  });
}
