import { and, desc, eq, gte, lte, or, sql, type SQL } from 'drizzle-orm';
import { purchaseOrders, supplierBills, supplierPayments, suppliers } from '@tezaccount/db';
import type { ListRanges } from '@tezaccount/shared';
import { listAmountRange, listDocumentReference, listNumberRange } from '../../infra/list-range.helper.js';
import { buildAllowlistedOrder, type SortDirection } from '../../infra/list-sort.helper.js';
import { buildSearchTextTokenSql, escapeLikeToken } from '../../infra/pagination.helper.js';

export interface PurchasesFilterOpts extends ListRanges {
  registerOnly?: boolean;
  filter?: string;
  bankAccountId?: string;
  limit?: number;
  offset?: number;
  slim?: boolean;
  q?: string;
  tab?: 'bills' | 'orders' | 'payments';
  supplierId?: string;
  statusFilter?: 'all' | 'open' | 'paid';
  paymentMode?: string;
  dateFrom?: string;
  dateTo?: string;
  sortBy?: string;
  sortDir?: SortDirection;
}

export function buildPurchaseBillsWhere(
  organizationId: string,
  billTypes: Array<'VI' | 'VC'>,
  opts?: PurchasesFilterOpts
): SQL | undefined {
  const clauses: SQL[] = [eq(supplierBills.organizationId, organizationId)];

  if (billTypes.length === 1) {
    clauses.push(eq(supplierBills.docType, billTypes[0] ?? 'VI'));
  }

  if (opts?.tab && opts.tab !== 'bills') {
    return and(...clauses);
  }

  const q = (opts?.q ?? '').trim();

  if (q) {
    const esc = `%${escapeLikeToken(q.toLowerCase())}%`;
    const supTok = buildSearchTextTokenSql(q, 's.search_text');

    clauses.push(
      or(
        sql`LOWER(${supplierBills.billNumber}) LIKE ${esc} ESCAPE '\\'`,
        sql`LOWER(COALESCE(${supplierBills.reference}, '')) LIKE ${esc} ESCAPE '\\'`,
        sql`LOWER(COALESCE(${supplierBills.notes}, '')) LIKE ${esc} ESCAPE '\\'`,
        sql`LOWER(COALESCE(${supplierBills.shipmentRef}, '')) LIKE ${esc} ESCAPE '\\'`,
        sql`${supplierBills.supplierId} IN (SELECT s.id FROM suppliers s WHERE s.organization_id = ${organizationId} AND (${supTok ?? sql`TRUE`} OR LOWER(s.mobile) LIKE ${esc}))`
      ) ?? sql`TRUE`
    );
  }

  if (opts?.supplierId) {
    clauses.push(eq(supplierBills.supplierId, opts.supplierId));
  }

  if (opts?.dateFrom) {
    clauses.push(gte(supplierBills.billDate, opts.dateFrom));
  }

  if (opts?.dateTo) {
    clauses.push(lte(supplierBills.billDate, opts.dateTo));
  }

  if (opts?.statusFilter === 'open') {
    clauses.push(sql`${supplierBills.balanceDueMinor} > 0 AND ${supplierBills.status} <> 'voided'`);
  } else if (opts?.statusFilter === 'paid') {
    clauses.push(sql`${supplierBills.balanceDueMinor} <= 0 AND ${supplierBills.status} <> 'voided'`);
  }

  return and(...clauses,
    opts?.filter ? eq(supplierBills.docType, opts.filter) : undefined,
    listDocumentReference(supplierBills.reference, opts?.docNo),
    listNumberRange(supplierBills.billNumber, opts?.numberFrom, opts?.numberTo),
    listAmountRange(supplierBills.totalMinor, opts?.minAmount, opts?.maxAmount),
    listAmountRange(supplierBills.balanceDueMinor, opts?.minBalance, opts?.maxBalance)
  );
}

export function buildPurchasePaymentsWhere(organizationId: string, opts?: PurchasesFilterOpts): SQL | undefined {
  const clauses: SQL[] = [eq(supplierPayments.organizationId, organizationId)];

  if (opts?.tab && opts.tab !== 'payments') {
    return and(...clauses);
  }

  const q = (opts?.q ?? '').trim();

  if (q) {
    const esc = `%${escapeLikeToken(q.toLowerCase())}%`;
    const supTok = buildSearchTextTokenSql(q, 's.search_text');

    clauses.push(
      or(
        sql`LOWER(${supplierPayments.voucherNo}) LIKE ${esc} ESCAPE '\\'`,
        sql`LOWER(COALESCE(${supplierPayments.reference}, '')) LIKE ${esc} ESCAPE '\\'`,
        sql`LOWER(COALESCE(${supplierPayments.notes}, '')) LIKE ${esc} ESCAPE '\\'`,
        sql`${supplierPayments.supplierId} IN (SELECT s.id FROM suppliers s WHERE s.organization_id = ${organizationId} AND (${supTok ?? sql`TRUE`} OR LOWER(s.mobile) LIKE ${esc}))`
      ) ?? sql`TRUE`
    );
  }

  if (opts?.supplierId) {
    clauses.push(eq(supplierPayments.supplierId, opts.supplierId));
  }

  if (opts?.paymentMode && opts.paymentMode !== 'all') {
    clauses.push(eq(supplierPayments.paymentMode, opts.paymentMode));
  }

  if (opts?.dateFrom) {
    clauses.push(gte(supplierPayments.paymentDate, opts.dateFrom));
  }

  if (opts?.dateTo) {
    clauses.push(lte(supplierPayments.paymentDate, opts.dateTo));
  }

  return and(...clauses,
    opts?.bankAccountId ? eq(supplierPayments.bankAccountId, opts.bankAccountId) : undefined,
    opts?.filter ? eq(supplierPayments.status, opts.filter) : undefined,
    listDocumentReference(supplierPayments.reference, opts?.docNo),
    listNumberRange(supplierPayments.voucherNo, opts?.numberFrom, opts?.numberTo),
    listAmountRange(supplierPayments.totalSettledMinor, opts?.minAmount, opts?.maxAmount),
    listAmountRange(supplierPayments.unallocatedMinor, opts?.minBalance, opts?.maxBalance)
  );
}

export function buildPurchaseOrdersWhere(organizationId: string, opts?: PurchasesFilterOpts): SQL | undefined {
  const clauses: SQL[] = [eq(purchaseOrders.organizationId, organizationId)];

  if (opts?.tab && opts.tab !== 'orders') {
    return and(...clauses);
  }

  const q = (opts?.q ?? '').trim();

  if (q) {
    const esc = `%${escapeLikeToken(q.toLowerCase())}%`;
    const supTok = buildSearchTextTokenSql(q, 's.search_text');

    clauses.push(
      or(
        sql`LOWER(${purchaseOrders.poNumber}) LIKE ${esc} ESCAPE '\\'`,
        sql`LOWER(COALESCE(${purchaseOrders.notes}, '')) LIKE ${esc} ESCAPE '\\'`,
        sql`LOWER(${purchaseOrders.shipmentRef}) LIKE ${esc}`,
        sql`${purchaseOrders.supplierId} IN (SELECT s.id FROM suppliers s WHERE s.organization_id = ${organizationId} AND (${supTok ?? sql`TRUE`} OR LOWER(s.mobile) LIKE ${esc}))`
      ) ?? sql`TRUE`
    );
  }

  if (opts?.supplierId) {
    clauses.push(eq(purchaseOrders.supplierId, opts.supplierId));
  }

  if (opts?.dateFrom) {
    clauses.push(gte(purchaseOrders.orderDate, opts.dateFrom));
  }

  if (opts?.dateTo) {
    clauses.push(lte(purchaseOrders.orderDate, opts.dateTo));
  }

  return and(...clauses,
    opts?.filter ? eq(purchaseOrders.status, opts.filter) : undefined,
    listNumberRange(purchaseOrders.poNumber, opts?.numberFrom, opts?.numberTo),
    listAmountRange(purchaseOrders.totalMinor, opts?.minAmount, opts?.maxAmount)
  );
}

export function buildPurchasesOrders(hideCost: boolean, opts?: PurchasesFilterOpts) {
  const billOrder = buildAllowlistedOrder({
    map: {
      number: supplierBills.billNumber, date: supplierBills.billDate, dueDate: supplierBills.dueDate,
      status: supplierBills.status, supplier: suppliers.businessName,
      ...(hideCost ? {} : { total: supplierBills.totalMinor, balanceDue: supplierBills.balanceDueMinor }),
    },
    sortBy: !opts?.tab || opts.tab === 'bills' ? opts?.sortBy : undefined, sortDir: opts?.sortDir,
    fallback: [desc(supplierBills.billDate), desc(supplierBills.createdAt), desc(supplierBills.id)],
    tieBreaker: supplierBills.id,
  });
  const payOrder = buildAllowlistedOrder({
    map: {
      voucherNo: supplierPayments.voucherNo, date: supplierPayments.paymentDate, supplier: suppliers.businessName,
      ...(hideCost ? {} : { cashAmount: supplierPayments.cashAmountMinor, wht: supplierPayments.whtAmountMinor, totalSettled: supplierPayments.totalSettledMinor }),
    },
    sortBy: opts?.tab === 'payments' ? opts?.sortBy : undefined, sortDir: opts?.sortDir,
    fallback: [desc(supplierPayments.paymentDate), desc(supplierPayments.createdAt), desc(supplierPayments.id)],
    tieBreaker: supplierPayments.id,
  });
  const poOrder = buildAllowlistedOrder({
    map: {
      number: purchaseOrders.poNumber, date: purchaseOrders.orderDate, status: purchaseOrders.status, supplier: suppliers.businessName,
      ...(hideCost ? {} : { total: purchaseOrders.totalMinor }),
    },
    sortBy: opts?.tab === 'orders' ? opts?.sortBy : undefined, sortDir: opts?.sortDir,
    fallback: [desc(purchaseOrders.orderDate), desc(purchaseOrders.createdAt), desc(purchaseOrders.id)],
    tieBreaker: purchaseOrders.id,
  });

  return { billOrder, payOrder, poOrder };
}
