import { and, desc, eq, gt, gte, inArray, lt, lte, or, sql, type SQL } from 'drizzle-orm';
import { customers, salesInvoices, salesReceipts } from '@tezaccount/db';
import { type ListRanges } from '@tezaccount/shared';
import { listAmountRange, listDocumentReference, listNumberRange } from '../../infra/list-range.helper.js';
import { buildAllowlistedOrder, type SortDirection } from '../../infra/list-sort.helper.js';
import { buildSearchTextTokenSql, escapeLikeToken, type ParsedPageQuery } from '../../infra/pagination.helper.js';

type SalesDocumentFilters = ListRanges & Pick<ParsedPageQuery,
  'q' | 'customerId' | 'customerIds' | 'dateFrom' | 'dateTo' | 'sortBy' | 'sortDir' | 'documentStatus'
>;

export type SalesInvoiceFilterOpts = SalesDocumentFilters & Pick<ParsedPageQuery, 'docType' | 'statusFilter'>;
export type SalesReceiptFilterOpts = SalesDocumentFilters & { paymentMode?: string; bankAccountId?: string };

function salesDocumentWhere(organizationId: string, kind: 'invoices' | 'receipts', opts: SalesDocumentFilters) {
  const invoice = kind === 'invoices';
  const table = invoice ? salesInvoices : salesReceipts;
  const number = invoice ? salesInvoices.invoiceNumber : salesReceipts.voucherNo;
  const date = invoice ? salesInvoices.invoiceDate : salesReceipts.receiptDate;
  const amount = invoice ? salesInvoices.totalMinor : salesReceipts.cashAmountMinor;
  const balance = invoice ? salesInvoices.balanceDueMinor : salesReceipts.unallocatedMinor;
  const q = opts.q?.trim();
  let search: SQL | undefined;

  if (q) {
    const esc = '%' + escapeLikeToken(q.toLowerCase()) + '%';
    const customerTokens = buildSearchTextTokenSql(q, 'c.search_text');

    search = or(
      sql`LOWER(${number}) LIKE ${esc}`,
      sql`LOWER(${table.reference}) LIKE ${esc}`,
      sql`LOWER(${table.notes}) LIKE ${esc}`,
      sql`${table.customerId} IN (
        SELECT c.id FROM customers c WHERE c.organization_id = ${organizationId}
        AND (${customerTokens} OR LOWER(c.mobile) LIKE ${esc})
      )`
    );
  }

  return and(
    eq(table.organizationId, organizationId),
    search,
    listDocumentReference(table.reference, opts.docNo),
    opts.customerId ? eq(table.customerId, opts.customerId) : undefined,
    opts.customerIds?.length ? inArray(table.customerId, opts.customerIds) : undefined,
    opts.dateFrom ? gte(date, opts.dateFrom) : undefined,
    opts.dateTo ? lte(date, opts.dateTo) : undefined,
    listNumberRange(number, opts.numberFrom, opts.numberTo),
    listAmountRange(amount, opts.minAmount, opts.maxAmount),
    listAmountRange(balance, opts.minBalance, opts.maxBalance)
  );
}

export const openInvoice = and(
  eq(salesInvoices.docType, 'SI'),
  inArray(salesInvoices.status, ['approved', 'partially_paid']),
  gt(salesInvoices.balanceDueMinor, 0n)
);

export function buildSalesInvoicesWhere(
  organizationId: string,
  allowedDocTypes: Array<'SI' | 'SC'>,
  today: string,
  opts: SalesInvoiceFilterOpts = {}
) {
  const state = opts.documentStatus;
  const status = state === 'overdue'
    ? and(openInvoice, lt(salesInvoices.dueDate, today))
    : undefined;

  return and(
    salesDocumentWhere(organizationId, 'invoices', opts),
    allowedDocTypes.length < 2 ? inArray(salesInvoices.docType, allowedDocTypes) : undefined,
    opts.docType ? eq(salesInvoices.docType, opts.docType) : undefined,
    opts.statusFilter === 'open' ? openInvoice : undefined,
    opts.statusFilter === 'paid' ? sql`${salesInvoices.balanceDueMinor} <= 0 AND ${salesInvoices.status} <> 'voided'` : undefined,
    state && state !== 'all' ? status ?? eq(salesInvoices.status, state) : undefined
  );
}

export function buildSalesReceiptsWhere(organizationId: string, opts: SalesReceiptFilterOpts = {}) {
  const state = opts.documentStatus;
  const status = state === 'unallocated'
    ? and(eq(salesReceipts.status, 'posted'), gt(salesReceipts.unallocatedMinor, 0n))
    : undefined;

  return and(
    salesDocumentWhere(organizationId, 'receipts', opts),
    opts.paymentMode && opts.paymentMode !== 'all' ? eq(salesReceipts.paymentMode, opts.paymentMode) : undefined,
    opts.bankAccountId ? eq(salesReceipts.bankAccountId, opts.bankAccountId) : undefined,
    state && state !== 'all' ? status ?? eq(salesReceipts.status, state) : undefined
  );
}

export function salesDocumentOrder(kind: 'invoices' | 'receipts', sortBy?: string, sortDir?: SortDirection): SQL[] {
  const invoice = kind === 'invoices';
  const table = invoice ? salesInvoices : salesReceipts;
  const date = invoice ? salesInvoices.invoiceDate : salesReceipts.receiptDate;
  const fields = invoice ? {
    dueDate: salesInvoices.dueDate, number: salesInvoices.invoiceNumber, total: salesInvoices.totalMinor,
    balanceDue: salesInvoices.balanceDueMinor, docType: salesInvoices.docType, tax: salesInvoices.taxMinor,
    subtotal: salesInvoices.subtotalMinor, discount: salesInvoices.discountMinor,
  } : {
    voucherNo: salesReceipts.voucherNo, cashAmount: salesReceipts.cashAmountMinor, totalSettled: salesReceipts.totalSettledMinor,
    paymentMode: salesReceipts.paymentMode, whtAmount: salesReceipts.whtAmountMinor, unallocated: salesReceipts.unallocatedMinor,
  };

  return buildAllowlistedOrder({
    map: {
      ...fields, date, reference: table.reference, status: table.status, createdAt: table.createdAt,
      customer: customers.businessName, accountNumber: customers.accountNumber,
    },
    sortBy, sortDir,
    fallback: [desc(date), desc(table.createdAt), desc(table.id)],
    tieBreaker: table.id,
  });
}
