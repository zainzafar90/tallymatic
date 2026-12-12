import { and, eq, gte, inArray, lte, ne, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { goodsReceiptLines, journalEntries, salesInvoices, stockLots, supplierBills, type TezAccountTx } from '@tezaccount/db';

interface Period {
  fromDate?: string;
  toDate?: string;
}

const TAX_STATUSES = ['approved', 'partially_fulfilled', 'fulfilled', 'partially_paid', 'paid', 'voided'];

function periodMovement(date: string, voidDate: string | null, period: Period) {
  const included = (value: string) => (!period.fromDate || value >= period.fromDate) && (!period.toDate || value <= period.toDate);

  return Number(included(date)) - Number(Boolean(voidDate && included(voidDate)));
}

export async function queryTaxDocumentsTx(tx: TezAccountTx, side: 'sales' | 'purchases', period: Period) {
  const sales = side === 'sales';
  const doc = sales ? salesInvoices : supplierBills;
  const date = sales ? salesInvoices.invoiceDate : supplierBills.billDate;
  const rows = await tx.select({
    id: doc.id, date, status: doc.status, docType: doc.docType, voidDate: journalEntries.entryDate,
    docNumber: sales ? salesInvoices.invoiceNumber : supplierBills.billNumber,
    partyId: sales ? salesInvoices.customerId : supplierBills.supplierId,
    taxable: sales ? sql`${salesInvoices.subtotalMinor} - ${salesInvoices.discountMinor}`.mapWith(BigInt) : supplierBills.subtotalMinor,
    tax: doc.taxMinor, total: doc.totalMinor,
  }).from(doc)
    .leftJoin(journalEntries, eq(journalEntries.id, doc.voidedByJournalId))
    .where(and(
      inArray(doc.status, TAX_STATUSES), ne(doc.origin, 'opening_balance'),
      inArray(doc.docType, sales ? ['SI', 'SC'] : ['VI', 'VC']),
      period.toDate ? lte(date, period.toDate) : undefined,
      period.fromDate ? or(gte(date, period.fromDate), gte(journalEntries.entryDate, period.fromDate)) : undefined,
    ));

  return rows.flatMap(row => {
    const movement = periodMovement(row.date, row.voidDate, period);

    if (!movement || (row.status === 'voided' && !row.voidDate)) {
      return [];
    }

    const sign = row.docType === 'SC' || row.docType === 'VC' ? -movement : movement;
    const multiplier = BigInt(sign);

    return [{
      id: row.id, partyId: row.partyId, docType: row.docType, docNumber: row.docNumber, sign,
      date: movement < 0 && row.voidDate ? row.voidDate : row.date,
      taxable: row.taxable * multiplier, tax: row.tax * multiplier, total: row.total * multiplier,
    }];
  });
}

export async function queryPurchasedQuantitiesTx(tx: TezAccountTx, period: Required<Period>) {
  const receiptJournal = alias(journalEntries, 'receipt_journal');
  const lots = await tx.select({
    productId: stockLots.productId, qty: stockLots.qtyReceivedBase, date: stockLots.receivedDate, voidDate: journalEntries.entryDate,
  }).from(stockLots)
    .leftJoin(supplierBills, and(eq(stockLots.sourceDocType, 'VI'), eq(stockLots.sourceDocId, supplierBills.id)))
    .leftJoin(goodsReceiptLines, eq(goodsReceiptLines.lotId, stockLots.id))
    .leftJoin(receiptJournal, eq(receiptJournal.id, goodsReceiptLines.journalEntryId))
    .leftJoin(journalEntries, or(eq(journalEntries.id, supplierBills.voidedByJournalId), eq(journalEntries.id, receiptJournal.reversedByEntryId)))
    .where(and(
      inArray(stockLots.sourceDocType, ['VI', 'GRN']), lte(stockLots.receivedDate, period.toDate),
      or(gte(stockLots.receivedDate, period.fromDate), gte(journalEntries.entryDate, period.fromDate)),
    ));
  const purchased = new Map<string, number>();

  for (const lot of lots) {
    const qty = Number(lot.qty) * periodMovement(lot.date, lot.voidDate, period);

    purchased.set(lot.productId, (purchased.get(lot.productId) ?? 0) + qty);
  }

  return purchased;
}
