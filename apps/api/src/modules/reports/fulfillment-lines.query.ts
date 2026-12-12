import { reportProductFilterTx } from './report-product-filter.js';
import { masterFieldFilter } from './master-field-filter.js';
import { and, desc, eq, gt, inArray, isNotNull, lte, ne, notInArray, or, sql } from 'drizzle-orm';
import {
  journalEntries, salesInvoices, customers, fulfillmentNotes as note, goodsReceiptLines as gr, products,
  purchaseBillAllocations as alloc, purchaseOrderLines as pl, purchaseOrders, salesOrders, supplierBills, suppliers, warehouses, type TezAccountTx,
} from '@tezaccount/db';
import { listNumberRange } from '../../infra/list-range.helper.js';
import { reportPeriod } from './report-table.js';
import type { ReportRunRequest } from './report-types.js';

function laterReversals(tx: TezAccountTx, org: string, date: string) {
  return tx.select({ id: journalEntries.id }).from(journalEntries)
    .where(and(eq(journalEntries.organizationId, org), gt(journalEntries.entryDate, date)));
}

function billAtCutoff(tx: TezAccountTx, { organizationId, toDate }: ReportRunRequest) {
  if (!toDate) {
    return notInArray(supplierBills.status, ['draft', 'pending_approval', 'voided']);
  }

  return and(lte(supplierBills.billDate, toDate), notInArray(supplierBills.status, ['draft', 'pending_approval']),
    or(ne(supplierBills.status, 'voided'), inArray(supplierBills.voidedByJournalId, laterReversals(tx, organizationId, toDate))));
}

function receiptStatus(tx: TezAccountTx, { organizationId, toDate }: ReportRunRequest) {
  if (!toDate) {
    return note.status;
  }

  const reversedLater = tx.select({ id: journalEntries.id }).from(journalEntries)
    .where(and(eq(journalEntries.organizationId, organizationId),
      inArray(journalEntries.reversedByEntryId, laterReversals(tx, organizationId, toDate))));

  return sql<string>`case when ${note.status} = 'voided' and ${inArray(gr.journalEntryId, reversedLater)}
    then 'received' else ${note.status} end`;
}

function dispatchStatus(tx: TezAccountTx, { organizationId, toDate }: ReportRunRequest) {
  if (!toDate) {
    return note.status;
  }

  const i = salesInvoices;
  const invoiced = tx.select({ id: i.id }).from(i)
    .where(and(eq(i.organizationId, organizationId), eq(i.docType, 'SI'), isNotNull(i.sourceOrderId),
      lte(i.invoiceDate, toDate), notInArray(i.status, ['draft', 'pending_approval']),
      or(ne(i.status, 'voided'), inArray(i.voidedByJournalId, laterReversals(tx, organizationId, toDate)))));

  /* Legacy reversals cleared the invoice link. */
  const prior = tx.select({ orderId: i.sourceOrderId }).from(i)
    .innerJoin(journalEntries, and(eq(journalEntries.organizationId, organizationId), eq(journalEntries.id, i.voidedByJournalId)))
    .where(and(eq(i.organizationId, organizationId), eq(i.docType, 'SI'), eq(i.status, 'voided'),
      eq(journalEntries.entryDate, note.dispatchVoidedOn), lte(i.invoiceDate, toDate),
      sql`not exists (select 1 from fulfillment_notes f where f.organization_id = ${organizationId}
        and f.doc_type = 'GDN' and f.linked_invoice_id = ${i.id})`));

  return sql<string>`case
    when ${note.status} = 'cancelled' and coalesce(${note.dispatchVoidedOn}, '') <= ${toDate} then 'cancelled'
    when ${inArray(note.linkedInvoiceId, invoiced)} then 'invoiced'
    when ${note.status} = 'cancelled' and ${note.linkedInvoiceId} is null and ${inArray(note.sourceOrderId, prior)} then 'invoiced'
    else 'dispatched' end`;
}

export async function loadNoteLines(tx: TezAccountTx, req: ReportRunRequest, receipt: boolean) {
  const party = receipt ? suppliers : customers;
  const org = req.organizationId;
  const header = {
    id: note.id, docNumber: note.docNumber, date: note.docDate, partyId: note.partyId, account: party.accountNumber, party: party.businessName,
    locationId: note.warehouseId, location: warehouses.name, notes: note.notes,
    code: products.code, product: products.name, productId: products.id,
  };
  const partyJoin = and(eq(party.organizationId, org), eq(party.id, note.partyId));
  const locationJoin = and(eq(warehouses.organizationId, org), eq(warehouses.id, note.warehouseId));
  const where = and(
    eq(note.organizationId, org), eq(note.docType, receipt ? 'GRN' : 'GDN'),
    eq(note.partyType, receipt ? 'supplier' : 'customer'), reportPeriod(note.docDate, req),
    masterFieldFilter(party.customFields, req), listNumberRange(note.docNumber, req.numberFrom, req.numberTo),
    req.partyId ? eq(note.partyId, req.partyId) : undefined,
    req.warehouseId ? eq(note.warehouseId, req.warehouseId) : undefined,
    await reportProductFilterTx(tx, req)
  );
  const order = [desc(note.docDate), desc(note.createdAt), note.id];

  if (!receipt) {
    const items = sql`lateral jsonb_array_elements(case when jsonb_typeof(${note.linesJson}) = 'array'
      then ${note.linesJson} else '[]'::jsonb end) with ordinality as item(data, seq)`;

    return tx.select({
      ...header, status: dispatchStatus(tx, req), source: salesOrders.docNumber, qty: sql<string>`item.data->>'qty'`,
      billed: sql<string | null>`null`,
    }).from(note).innerJoin(party, partyJoin).leftJoin(warehouses, locationJoin)
      .leftJoin(salesOrders, and(eq(salesOrders.organizationId, org), eq(salesOrders.id, note.sourceOrderId)))
      .leftJoin(items, sql`true`)
      .leftJoin(products, and(eq(products.organizationId, org), sql`${products.id}::text = item.data->>'productId'`))
      .where(where).orderBy(...order, sql`item.seq`);
  }

  const billed = tx.select({
    lineId: alloc.receiptLineId, qty: sql<string>`sum(${alloc.qtyBase})::text`.as('billed_qty'),
  }).from(alloc).innerJoin(supplierBills, and(eq(supplierBills.organizationId, org), eq(supplierBills.id, alloc.billId)))
    .where(and(eq(alloc.organizationId, org), billAtCutoff(tx, req)))
    .groupBy(alloc.receiptLineId).as('billed');

  return tx.select({
    ...header, status: receiptStatus(tx, req), source: purchaseOrders.poNumber, qty: gr.qtyBase, billed: billed.qty,
  }).from(note).innerJoin(party, partyJoin).leftJoin(warehouses, locationJoin)
    .leftJoin(purchaseOrders, and(eq(purchaseOrders.organizationId, org), eq(purchaseOrders.id, note.sourceOrderId)))
    .leftJoin(gr, and(eq(gr.organizationId, org), eq(gr.receiptId, note.id)))
    .leftJoin(pl, and(eq(pl.organizationId, org), eq(pl.id, gr.orderLineId)))
    .leftJoin(products, and(eq(products.organizationId, org), eq(products.id, pl.productId)))
    .leftJoin(billed, eq(billed.lineId, gr.id))
    .where(where).orderBy(...order, gr.id);
}
