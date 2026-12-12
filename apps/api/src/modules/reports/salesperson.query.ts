import { and, asc, eq, gt, inArray, isNotNull, ne, sql } from 'drizzle-orm';
import { invoiceSellerId, postedSaleStatuses } from '../workforce/sales-credit-attribution.js';
import { claims, customers, employees, salesInvoices as invoice, type TezAccountTx } from '@tezaccount/db';
import { masterFieldFilter } from './master-field-filter.js';
import { reportPeriod } from './report-table.js';
import type { ReportRunRequest } from './report-types.js';

export async function salespersonDocuments(tx: TezAccountTx, req: Pick<ReportRunRequest,
  'organizationId' | 'salespersonId' | 'partyId' | 'docType' | 'masterFields' | 'fromDate' | 'toDate'>) {
  const org = req.organizationId;

  const sales = await tx.select({
    id: invoice.id, number: invoice.invoiceNumber, date: invoice.invoiceDate, type: invoice.docType,
    code: employees.code, employeeId: employees.id, salesperson: employees.name, rate: employees.commissionRateBps,
    customerId: customers.id, customer: customers.businessName, amount: invoice.totalMinor,
    commission: invoice.commissionMinor,
  }).from(invoice)
    .innerJoin(employees, and(eq(employees.organizationId, org), eq(employees.id, invoiceSellerId)))
    .innerJoin(customers, and(eq(customers.organizationId, org), eq(customers.id, invoice.customerId)))
    .where(and(
      eq(invoice.organizationId, org), eq(invoice.origin, 'transaction'),
      inArray(invoice.status, postedSaleStatuses),
      req.salespersonId ? eq(employees.id, req.salespersonId) : undefined,
      req.partyId ? eq(invoice.customerId, req.partyId) : undefined, masterFieldFilter(customers.customFields, req),
      req.docType ? eq(invoice.docType, req.docType) : undefined, reportPeriod(invoice.invoiceDate, req)
    )).orderBy(employees.code, asc(invoice.invoiceDate), invoice.invoiceNumber, invoice.id);

  if (req.docType) {
    return sales;
  }

  const allowances = await tx.select({
    id: claims.id, number: claims.claimNumber, date: claims.claimDate, type: sql<string>`'CLM'`,
    code: employees.code, employeeId: employees.id, salesperson: employees.name, rate: employees.commissionRateBps,
    customerId: customers.id, customer: customers.businessName, amount: claims.approvedAmountMinor,
    commission: sql`0`.mapWith(BigInt),
  }).from(claims)
    .innerJoin(invoice, and(eq(invoice.organizationId, org), eq(invoice.id, claims.sourceInvoiceId)))
    .innerJoin(employees, and(eq(employees.organizationId, org), eq(employees.id, invoice.salespersonId)))
    .innerJoin(customers, and(eq(customers.organizationId, org), eq(customers.id, invoice.customerId)))
    .where(and(
      eq(claims.organizationId, org), ne(claims.claimStatus, 'rejected'), ne(claims.resolution, 'direct_swap'),
      gt(claims.approvedAmountMinor, 0n), isNotNull(claims.journalEntryId), reportPeriod(claims.claimDate, req),
      req.salespersonId ? eq(employees.id, req.salespersonId) : undefined,
      req.partyId ? eq(invoice.customerId, req.partyId) : undefined, masterFieldFilter(customers.customFields, req)
    ));

  return [...sales, ...allowances].sort((a, b) => a.code.localeCompare(b.code) || a.date.localeCompare(b.date)
    || a.number.localeCompare(b.number) || a.id.localeCompare(b.id));
}

export type SellerDocument = Awaited<ReturnType<typeof salespersonDocuments>>[number];

export function signedTotal(row: SellerDocument) {
  return row.type === 'SI' ? row.amount : -row.amount;
}
