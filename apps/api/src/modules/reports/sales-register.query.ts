import { and, desc, eq, gte, inArray, lte, notInArray, sql } from 'drizzle-orm';
import { customers, invoiceUnitSlices, salesInvoiceLines, salesInvoices, type TezAccountTx } from '@tezaccount/db';
import { listNumberRange } from '../../infra/list-range.helper.js';
import type { ReportRunRequest } from './report-types.js';

export async function querySalesRegisterTx(tx: TezAccountTx, req: ReportRunRequest) {
  const { organizationId, fromDate, toDate, partyId, businessUnitId, customerIds, docType } = req;
  const where = and(
    eq(salesInvoices.organizationId, organizationId),
    eq(salesInvoices.origin, 'transaction'),
    notInArray(salesInvoices.status, ['voided', 'draft', 'pending_approval']),
    partyId ? eq(salesInvoices.customerId, partyId) : undefined,
    customerIds ? inArray(salesInvoices.customerId, customerIds) : undefined,
    docType ? eq(salesInvoices.docType, docType) : undefined,
    listNumberRange(salesInvoices.invoiceNumber, req.numberFrom, req.numberTo),
    fromDate ? gte(salesInvoices.invoiceDate, fromDate) : undefined,
    toDate ? lte(salesInvoices.invoiceDate, toDate) : undefined
  );
  const customerJoin = and(eq(customers.organizationId, organizationId), eq(customers.id, salesInvoices.customerId));
  const order = [desc(salesInvoices.invoiceDate), desc(salesInvoices.createdAt), desc(salesInvoices.id)];
  const document = {
    customerId: salesInvoices.customerId,
    customer: customers.businessName,
    docType: salesInvoices.docType,
    invoiceNumber: salesInvoices.invoiceNumber,
    invoiceDate: salesInvoices.invoiceDate,
    status: salesInvoices.status,
  };

  if (!businessUnitId) {
    return tx.select({
      ...document,
      subtotalMinor: salesInvoices.subtotalMinor,
      taxMinor: salesInvoices.taxMinor,
      totalMinor: salesInvoices.totalMinor,
      balanceDueMinor: salesInvoices.balanceDueMinor,
    }).from(salesInvoices).innerJoin(customers, customerJoin).where(where).orderBy(...order);
  }

  const lines = salesInvoiceLines;
  const slices = invoiceUnitSlices;

  return tx.select({
    ...document,
    subtotalMinor: sql`SUM(${lines.lineTotalMinor} - ${lines.taxMinor} + ${lines.discountMinor})`.mapWith(BigInt),
    taxMinor: sql`SUM(${lines.taxMinor})`.mapWith(BigInt),
    totalMinor: sql`SUM(${lines.lineTotalMinor})`.mapWith(BigInt),
    balanceDueMinor: sql`COALESCE(${slices.remainingAmountMinor}, 0)`.mapWith(BigInt),
  })
    .from(salesInvoices)
    .innerJoin(customers, customerJoin)
    .innerJoin(lines, and(
      eq(lines.organizationId, organizationId),
      eq(lines.invoiceId, salesInvoices.id),
      eq(lines.businessUnitId, businessUnitId)
    ))
    .leftJoin(slices, and(
      eq(slices.organizationId, organizationId),
      eq(slices.documentId, salesInvoices.id),
      eq(slices.documentType, salesInvoices.docType),
      eq(slices.businessUnitId, businessUnitId)
    ))
    .where(where)
    .groupBy(salesInvoices.id, customers.id, slices.id)
    .orderBy(...order);
}
