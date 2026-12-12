import { matchesSelection } from './report-selection.js';
import { reportProductFilterTx } from './report-product-filter.js';
import { masterFieldFilter } from './master-field-filter.js';
import { and, desc, eq, gte, inArray, lte, notInArray, sql, type SQL } from 'drizzle-orm';
import { categories, products, customers, invoiceUnitSlices, salesInvoiceLines, salesInvoices, type TezAccountTx } from '@tezaccount/db';
import { listNumberRange } from '../../infra/list-range.helper.js';
import type { ReportRunRequest } from './report-types.js';

export function salesWhere(req: ReportRunRequest, origin = 'transaction', fields: typeof customers.customFields | typeof products.customFields = customers.customFields) {
  const { organizationId, fromDate, toDate, partyId, customerIds, docType, docTypes } = req;

  return and(
    eq(salesInvoices.organizationId, organizationId),
    masterFieldFilter(fields, req), eq(salesInvoices.origin, origin),
    notInArray(salesInvoices.status, ['voided', 'draft', 'pending_approval']),
    partyId ? eq(salesInvoices.customerId, partyId) : undefined,
    customerIds ? inArray(salesInvoices.customerId, customerIds) : undefined,
    matchesSelection(salesInvoices.docType, docType, docTypes),
    listNumberRange(salesInvoices.invoiceNumber, req.numberFrom, req.numberTo),
    fromDate ? gte(salesInvoices.invoiceDate, fromDate) : undefined,
    toDate ? lte(salesInvoices.invoiceDate, toDate) : undefined
  );
}

export async function querySalesRegisterTx(tx: TezAccountTx, req: ReportRunRequest, origin = 'transaction') {
  const { organizationId, businessUnitId } = req;
  const where = salesWhere(req, origin);
  const customerJoin = and(eq(customers.organizationId, organizationId), eq(customers.id, salesInvoices.customerId));
  const order = [desc(salesInvoices.invoiceDate), desc(salesInvoices.createdAt), desc(salesInvoices.id)];
  const document = {
    id: salesInvoices.id, reference: salesInvoices.reference,
    dueDate: salesInvoices.dueDate,
    customerId: salesInvoices.customerId,
    customer: customers.businessName, account: customers.accountNumber,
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

export async function querySalesLinesTx(tx: TezAccountTx, req: ReportRunRequest, extra?: SQL) {
  const l = salesInvoiceLines;
  const i = salesInvoices;

  return tx.select({
    lineId: l.id, branchId: i.branchId, reference: i.reference,
    categoryId: categories.id, category: categories.name,
    invoiceId: i.id, date: i.invoiceDate, number: i.invoiceNumber, docType: i.docType,
    customerId: i.customerId, customer: customers.businessName, account: customers.accountNumber, line: l.lineNo,
    productId: l.productId, code: sql<string>`COALESCE(${l.soldProductCode}, ${products.code})`,
    product: sql<string>`COALESCE(${l.soldProductName}, ${products.name})`,
    qtyUom: l.qtyUom, unitPrice: l.unitPriceMinor, qty: l.qtyBase, discount: l.discountMinor, tax: l.taxMinor, total: l.lineTotalMinor,
  }).from(i)
    .innerJoin(customers, and(eq(customers.id, i.customerId), eq(customers.organizationId, req.organizationId)))
    .innerJoin(l, and(eq(l.invoiceId, i.id), eq(l.organizationId, req.organizationId)))
    .innerJoin(products, and(eq(products.id, l.productId), eq(products.organizationId, req.organizationId)))
    .leftJoin(categories, and(eq(categories.id, products.categoryId), eq(categories.organizationId, req.organizationId)))
    .where(and(salesWhere(req), extra, await reportProductFilterTx(tx, req),
      req.businessUnitId ? eq(l.businessUnitId, req.businessUnitId) : undefined))
    .orderBy(desc(i.invoiceDate), desc(i.createdAt), i.id, l.lineNo);
}
