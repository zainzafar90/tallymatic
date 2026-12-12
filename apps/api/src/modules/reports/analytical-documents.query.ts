import { matchesSelection } from './report-selection.js';
import { reportProductFilterTx } from './report-product-filter.js';
import { and, eq, inArray, notInArray, sql } from 'drizzle-orm';
import {
  customers, journalEntries as journal, products, purchaseOrderLines as pl, purchaseOrders as po,
  salesInvoices, salesOrderLines as sl, salesOrders as so, salesReceipts, supplierBills, supplierPayments, suppliers, type TezAccountTx,
} from '@tezaccount/db';
import { mulBps, toMinor, type AnalyticalPreset } from '@tezaccount/shared';
import { creditedInvoiceId } from '../workforce/sales-credit-attribution.js';
import type { AnalyticalPoint } from './analytical-crosstab.js';
import { masterFieldFilter } from './master-field-filter.js';
import { reportItemsTx } from './report-items.query.js';
import { reportPeriod } from './report-table.js';
import type { ReportRunRequest } from './report-types.js';
import { querySalesLinesTx } from './sales-register.query.js';

/* Legacy credits recorded consumption in posting audits. */
const salesBalance = sql`case when ${salesInvoices.docType} = 'SC' then
  greatest(0, ${salesInvoices.totalMinor} - coalesce(
    nullif(${salesInvoices.creditedMinor}, 0),
    (select (a.diff_json->>'appliedToInvoice')::numeric from audit_logs a
      where a.organization_id = ${salesInvoices.organizationId} and a.entity_id = ${salesInvoices.id}
        and a.entity_type = 'sales_credit' and a.event_type = 'post'
        and a.diff_json->>'appliedToInvoice' ~ '^[0-9]+$'
      order by a.created_at, a.id limit 1),
    (select original.credited_minor from sales_invoices original
      where original.id = ${creditedInvoiceId} and original.organization_id = ${salesInvoices.organizationId}
        and original.customer_id = ${salesInvoices.customerId} and original.doc_type = 'SI'),
    0))
  else ${salesInvoices.balanceDueMinor} end`.mapWith(BigInt);

function productGroup(pivot: AnalyticalPreset, id: string, name: string, partyId: string, party: string) {
  if (pivot.group === 'partyProduct') {
    return { groupKey: partyId + id, groupLabel: party + ' · ' + name };
  }

  return { groupKey: id, groupLabel: name };
}

export function documentConditions(req: ReportRunRequest, sales: boolean) {
  const doc = sales ? salesInvoices : supplierBills;
  const id = sales ? salesInvoices.customerId : supplierBills.supplierId;
  const ids = sales ? req.customerIds : req.supplierIds;

  return and(
    eq(doc.organizationId, req.organizationId), eq(doc.origin, 'transaction'),
    notInArray(doc.status, ['voided', 'draft', 'pending_approval']),
    masterFieldFilter(sales ? customers.customFields : suppliers.customFields, req),
    req.partyId ? eq(id, req.partyId) : undefined, ids ? inArray(id, ids) : undefined,
    req.docType ? eq(doc.docType, req.docType) : undefined,
    reportPeriod(sales ? salesInvoices.invoiceDate : supplierBills.billDate, req),
  );
}

export async function documentPoints(tx: TezAccountTx, req: ReportRunRequest, pivot: AnalyticalPreset, sales: boolean): Promise<AnalyticalPoint[]> {
  const org = req.organizationId;
  const doc = sales ? salesInvoices : supplierBills;
  const party = sales ? customers : suppliers;
  const partyId = sales ? salesInvoices.customerId : supplierBills.supplierId;
  const posted = inArray(doc.journalEntryId, tx.select({ id: journal.id }).from(journal)
    .where(and(eq(journal.organizationId, org), eq(journal.status, 'posted'))));

  if (sales && pivot.group !== 'party') {
    const lines = await querySalesLinesTx(tx, req, posted);

    return lines.map(l => {
      const sign = l.docType === 'SC' ? -1n : 1n;

      return {
        date: l.date, ...productGroup(pivot, l.productId, l.code + ' · ' + l.product, l.customerId, l.customer),
        values: {
          sales: sign * (l.total - l.tax), amount: sign * l.total, quantity: sign * toMinor(l.qty, 4),
          tax: sign * l.tax, discount: sign * l.discount,
        },
      };
    });
  }

  const documents = await tx.select({
    id: doc.id, date: sales ? salesInvoices.invoiceDate : supplierBills.billDate, docType: doc.docType,
    partyId, party: party.businessName, total: doc.totalMinor, tax: doc.taxMinor, paid: doc.paidMinor,
    discount: sales ? salesInvoices.discountMinor : sql`0`.mapWith(BigInt),
    balance: sales && (req.measureOne === 'balance' || req.measureTwo === 'balance') ? salesBalance : doc.balanceDueMinor,
  }).from(doc).innerJoin(party, and(eq(party.id, partyId), eq(party.organizationId, org))).where(and(documentConditions(req, sales), posted));

  if (pivot.group === 'party') {
    return documents.map(d => {
      const sign = d.docType === 'SC' || d.docType === 'VC' ? -1n : 1n;

      return {
        date: d.date, groupKey: d.partyId, groupLabel: d.party, values: {
          amount: sign * d.total, tax: sign * d.tax, discount: sign * d.discount,
          collected: sign > 0n ? d.paid : 0n, balance: sign * d.balance,
        },
      };
    });
  }

  const items = await reportItemsTx(tx, org, false, documents.map(d => d.id), await reportProductFilterTx(tx, req));
  const points: AnalyticalPoint[] = [];

  for (const d of documents) {
    const sign = d.docType === 'VC' ? -1n : 1n;

    for (const l of items.get(d.id) ?? []) {
      if (!l.productId) {
        continue;
      }

      points.push({
        date: d.date, ...productGroup(pivot, l.productId, l.code + ' · ' + l.product, d.partyId, d.party),
        values: { purchases: sign * l.amount, amount: sign * l.amount, quantity: l.qty === null ? null : sign * l.qty },
      });
    }
  }

  return points;
}

export async function settlementPoints(tx: TezAccountTx, req: ReportRunRequest, sales: boolean): Promise<AnalyticalPoint[]> {
  const settlement = sales ? salesReceipts : supplierPayments;
  const party = sales ? customers : suppliers;
  const partyId = sales ? salesReceipts.customerId : supplierPayments.supplierId;
  const ids = sales ? req.customerIds : req.supplierIds;
  const date = sales ? salesReceipts.receiptDate : supplierPayments.paymentDate;
  const rows = await tx.select({
    date, groupKey: partyId, groupLabel: party.businessName, cash: settlement.cashAmountMinor,
    settled: settlement.totalSettledMinor, wht: settlement.whtAmountMinor, unallocated: settlement.unallocatedMinor,
  }).from(settlement).innerJoin(party, and(eq(party.id, partyId), eq(party.organizationId, req.organizationId)))
    .where(and(
      eq(settlement.organizationId, req.organizationId), eq(settlement.status, 'posted'), reportPeriod(date, req),
      masterFieldFilter(party.customFields, req), ids ? inArray(partyId, ids) : undefined,
      req.partyId ? eq(partyId, req.partyId) : undefined
    ));

  return rows.map(({ date, groupKey, groupLabel, ...values }) => ({ date, groupKey, groupLabel, values }));
}

export async function orderPoints(tx: TezAccountTx, req: ReportRunRequest, pivot: AnalyticalPreset): Promise<AnalyticalPoint[]> {
  const purchase = pivot.source === 'purchaseOrders';
  const header = purchase ? po : so;
  const line = purchase ? pl : sl;
  const party = purchase ? suppliers : customers;
  const partyId = purchase ? po.supplierId : so.customerId;
  const date = purchase ? po.orderDate : so.docDate;
  const org = req.organizationId;
  const rows = await tx.select({
    date, partyId, party: party.businessName, currency: header.currencyCode,
    productId: products.id, code: products.code, product: products.name,
    ordered: purchase ? pl.qtyOrderedBase : sl.qtyOrdered,
    fulfilled: purchase ? pl.qtyReceivedBase : sl.qtyDispatched,
    billed: purchase ? pl.qtyBilledBase : sl.qtyInvoiced,
    gross: purchase ? sql`round(${pl.qtyOrderedBase} * ${pl.unitCostMinor})`.mapWith(BigInt)
      : sql`round(${sl.qtyOrdered} * ${sl.unitPriceMinor})`.mapWith(BigInt),
    total: purchase ? sql`0`.mapWith(BigInt) : sl.lineTotalMinor,
    discountBps: purchase ? sql<number>`0` : sl.discountBps,
  }).from(header)
    .innerJoin(line, and(eq(purchase ? pl.purchaseOrderId : sl.orderId, header.id), eq(line.organizationId, org)))
    .innerJoin(party, and(eq(party.id, partyId), eq(party.organizationId, org)))
    .innerJoin(products, and(eq(products.id, line.productId), eq(products.organizationId, org)))
    .where(and(
      masterFieldFilter(party.customFields, req),
      eq(header.organizationId, org), purchase ? undefined : eq(so.docType, 'SO'), reportPeriod(date, req),
      inArray(header.status, ['approved', 'partially_fulfilled', 'dispatched', 'completed', 'fulfilled']),
      matchesSelection(partyId, req.partyId, purchase ? req.supplierIds : req.customerIds), await reportProductFilterTx(tx, req)
    ));

  return rows.map(l => {
    const group = pivot.group === 'party' ? { groupKey: l.partyId, groupLabel: l.party }
      : productGroup(pivot, l.productId, l.code + ' · ' + l.product, l.partyId, l.party);
    const discount = mulBps(l.gross, l.discountBps);
    const amount = purchase ? l.gross : l.total;

    return {
      date: l.date, ...group, currency: l.currency, values: {
        amount, ordered: toMinor(l.ordered, 4), fulfilled: toMinor(l.fulfilled, 4), billed: toMinor(l.billed, 4),
        discount, tax: amount - l.gross + discount,
      },
    };
  });
}
