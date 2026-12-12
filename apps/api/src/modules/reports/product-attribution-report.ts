import { and, desc, eq, gt, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import {
  customers, employees, receiptUnitAllocations as a, salesInvoices as i, salesReceipts as r, type TezAccountTx,
} from '@tezaccount/db';
import { minorToNumber } from '@tezaccount/shared';
import { listNumberRange } from '../../infra/list-range.helper.js';
import { resolveOrgBaseCurrencyTx } from '../fx/fx-context.helper.js';
import { postedSaleStatuses } from '../workforce/sales-credit-attribution.js';
import { masterFieldFilter } from './master-field-filter.js';
import { groupRows, reportPeriod, reportTable, sumMinor } from './report-table.js';
import type { ReportRunRequest } from './report-types.js';

const attribution = [
  { key: 'assignedToProducts', label: 'Assigned to Products', type: 'number' },
  { key: 'unattributed', label: 'Unattributed Amount', type: 'number' },
] as const;

/* Neither source stores explicit Product allocations. */
function withoutProductLink(amount: number) {
  return { assignedToProducts: 0, unattributed: amount };
}

function customerScope(req: ReportRunRequest) {
  return and(
    eq(customers.organizationId, req.organizationId),
    req.partyId ? eq(customers.id, req.partyId) : undefined,
    req.customerIds ? inArray(customers.id, req.customerIds) : undefined,
    masterFieldFilter(customers.customFields, req)
  );
}

function activeInvoice(org: string) {
  return and(eq(i.organizationId, org), eq(i.docType, 'SI'), inArray(i.status, postedSaleStatuses), isNull(i.voidedByJournalId));
}

export async function invoiceRecoveryReport(tx: TezAccountTx, req: ReportRunRequest, digits: number, byInvoice: boolean) {
  const org = req.organizationId;
  const links = await tx.select({
    id: r.id, date: r.receiptDate, number: r.voucherNo, customer: customers.businessName,
    settled: r.totalSettledMinor, unallocated: r.unallocatedMinor,
    invoiceNo: i.invoiceNumber, invoiceDate: i.invoiceDate,
    amount: sql`coalesce(sum(${a.allocatedAmountMinor}), 0)`.mapWith(BigInt),
  }).from(r)
    .innerJoin(customers, and(eq(customers.id, r.customerId), customerScope(req)))
    .leftJoin(a, and(eq(a.organizationId, org), eq(a.settlementType, 'SR'), eq(a.settlementId, r.id)))
    .leftJoin(i, and(activeInvoice(org), eq(i.id, a.documentId), eq(i.customerId, r.customerId)))
    .where(and(
      eq(r.organizationId, org), eq(r.docType, 'SR'), eq(r.status, 'posted'), isNull(r.voidedByJournalId),
      req.branchId ? eq(r.branchId, req.branchId) : undefined,
      listNumberRange(r.voucherNo, req.numberFrom, req.numberTo),
      byInvoice ? and(isNotNull(i.id), reportPeriod(i.invoiceDate, req)) : reportPeriod(r.receiptDate, req)
    )).groupBy(r.id, customers.id, i.id)
    .orderBy(desc(r.receiptDate), r.voucherNo, r.id, i.invoiceDate, i.invoiceNumber, i.id);
  const receipts = groupRows(links, row => row.id);
  const data = receipts.flatMap(group => {
    const first = group[0];
    const linked = group.filter(row => row.invoiceNo !== null);
    const remaining = first.settled - linked.reduce((sum, row) => sum + row.amount, 0n);
    const rows = linked.map(row => ({ ...row, unallocated: 0n, other: 0n }));

    if (!byInvoice && (remaining !== 0n || first.unallocated !== 0n)) {
      rows.push({
        ...first, invoiceNo: null, invoiceDate: null, amount: remaining, other: remaining - first.unallocated,
      });
    }

    return rows;
  });
  const total = sumMinor(data, row => row.amount, digits);
  const rows = data.map(row => {
    const amount = minorToNumber(row.amount, digits);

    return {
      date: row.date, number: row.number, customer: row.customer, invoiceNo: row.invoiceNo, invoiceDate: row.invoiceDate,
      ...byInvoice ? {} : { unallocated: minorToNumber(row.unallocated, digits), other: minorToNumber(row.other, digits) },
      amount, ...withoutProductLink(amount),
    };
  });

  return reportTable(req, [
    { key: 'date', label: 'Receipt Date' }, { key: 'number', label: 'Voucher #' }, { key: 'customer', label: 'Customer' },
    { key: 'invoiceNo', label: 'Invoice #' }, { key: 'invoiceDate', label: 'Invoice Date' },
    ...byInvoice ? [] : [
      { key: 'unallocated', label: 'Unallocated', type: 'number' },
      { key: 'other', label: 'Other Unlinked Amount', type: 'number' },
    ] as const,
    { key: 'amount', label: 'Settled', type: 'number' }, ...attribution,
  ], rows, { count: receipts.length, settled: total, ...withoutProductLink(total) });
}

export async function commissionAttributionReport(tx: TezAccountTx, req: ReportRunRequest, bySeller: boolean) {
  const org = req.organizationId;
  const { baseDigits } = await resolveOrgBaseCurrencyTx(tx, org);
  const data = await tx.select({
    employeeId: employees.id, code: employees.code, salesperson: employees.name,
    count: sql`count(*)`.mapWith(Number), commission: sql`sum(${i.commissionMinor})`.mapWith(BigInt),
  }).from(i)
    .innerJoin(customers, and(eq(customers.id, i.customerId), customerScope(req)))
    .leftJoin(employees, and(eq(employees.id, i.salespersonId), eq(employees.organizationId, org)))
    .where(and(
      activeInvoice(org), eq(i.origin, 'transaction'), gt(i.commissionMinor, 0n), reportPeriod(i.invoiceDate, req),
      req.salespersonId ? eq(employees.id, req.salespersonId) : undefined,
      req.branchId ? eq(i.branchId, req.branchId) : undefined
    )).groupBy(employees.id).orderBy(employees.code, employees.id);
  const groups = groupRows(data, row => bySeller ? row.employeeId ?? '' : '');
  const total = sumMinor(data, row => row.commission, baseDigits);
  const { assignedToProducts, unattributed } = withoutProductLink(total);
  const rows = groups.map(group => {
    const { code, salesperson } = group[0];
    const commission = sumMinor(group, row => row.commission, baseDigits);

    return {
      ...bySeller ? { code, salesperson } : {}, count: group.reduce((sum, row) => sum + row.count, 0),
      commission, ...withoutProductLink(commission),
    };
  });

  return reportTable(req, [
    ...bySeller ? [{ key: 'code', label: 'Code' }, { key: 'salesperson', label: 'Salesperson' }] : [],
    { key: 'count', label: 'Invoices', type: 'number' },
    { key: 'commission', label: 'Invoice Estimate', type: 'number' }, ...attribution,
  ], rows, { total, assignedToProducts, unattributed });
}
