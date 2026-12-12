import { and, eq, gte, inArray, lte, ne, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { customers, goodsReceiptLines, journalEntries, salesInvoices, stockLots, supplierBills, suppliers, type TezAccountTx } from '@tezaccount/db';
import { masterFieldFilter } from '../reports/master-field-filter.js';
import { matchesSelection } from '../reports/report-selection.js';
import { listNumberRange } from '../../infra/list-range.helper.js';

interface Period {
  organizationId: string;
  fromDate?: string;
  toDate?: string;
}

const TAX_STATUSES = ['approved', 'partially_fulfilled', 'fulfilled', 'partially_paid', 'paid', 'voided'];

function periodMovement(date: string, voidDate: string | null, period: Period) {
  const included = (value: string) => (!period.fromDate || value >= period.fromDate) && (!period.toDate || value <= period.toDate);

  return Number(included(date)) - Number(Boolean(voidDate && included(voidDate)));
}

interface DocumentFilters extends Period {
  branchId?: string;
  masterFields?: string[][];
  partyId?: string;
  customerIds?: string[];
  supplierIds?: string[];
  docType?: string;
  docTypes?: string[];
  numberFrom?: string;
  numberTo?: string;
}

export async function queryTaxDocumentsTx(
  tx: TezAccountTx, side: 'sales' | 'purchases', period: DocumentFilters, mode: 'net' | 'movements' = 'net'
) {
  const org = period.organizationId;
  const sales = side === 'sales';
  const doc = sales ? salesInvoices : supplierBills;
  const date = sales ? salesInvoices.invoiceDate : supplierBills.billDate;
  const party = sales ? customers : suppliers;
  const partyId = sales ? salesInvoices.customerId : supplierBills.supplierId;
  const partyIds = sales ? period.customerIds : period.supplierIds;
  const docNumber = sales ? salesInvoices.invoiceNumber : supplierBills.billNumber;
  const rows = await tx.select({
    id: doc.id, date, status: doc.status, docType: doc.docType, voidDate: journalEntries.entryDate,
    docNumber, reference: doc.reference, partyId, party: party.businessName, account: party.accountNumber, ntn: party.ntn, stn: party.stn,
    taxable: sales ? sql`${salesInvoices.subtotalMinor} - ${salesInvoices.discountMinor}`.mapWith(BigInt) : supplierBills.subtotalMinor,
    tax: doc.taxMinor, total: doc.totalMinor,
  }).from(doc)
    .innerJoin(party, and(eq(party.organizationId, org), eq(party.id, partyId)))
    .leftJoin(journalEntries, and(eq(journalEntries.organizationId, org), eq(journalEntries.id, doc.voidedByJournalId)))
    .where(and(
      eq(doc.organizationId, org), inArray(doc.status, TAX_STATUSES), ne(doc.origin, 'opening_balance'),
      inArray(doc.docType, sales ? ['SI', 'SC'] : ['VI', 'VC']),
      period.branchId ? eq(doc.branchId, period.branchId) : undefined,
      period.partyId ? eq(partyId, period.partyId) : undefined,
      partyIds ? inArray(partyId, partyIds) : undefined, masterFieldFilter(party.customFields, period),
      matchesSelection(doc.docType, period.docType, period.docTypes),
      listNumberRange(docNumber, period.numberFrom, period.numberTo),
      period.toDate ? lte(date, period.toDate) : undefined,
      period.fromDate ? or(gte(date, period.fromDate), gte(journalEntries.entryDate, period.fromDate)) : undefined,
    ));

  return rows.flatMap(({ status, date, voidDate, ...row }) => {
    if (status === 'voided' && !voidDate) {
      return [];
    }

    function movement(effectiveDate: string, direction: number) {
      const sign = row.docType === 'SC' || row.docType === 'VC' ? -direction : direction;
      const multiplier = BigInt(sign);

      return {
        ...row, sign, date: effectiveDate,
        taxable: row.taxable * multiplier, tax: row.tax * multiplier, total: row.total * multiplier,
      };
    }

    const net = periodMovement(date, voidDate, period);

    if (net) {
      return [movement(net < 0 && voidDate ? voidDate : date, net)];
    }

    if (mode === 'movements' && voidDate && voidDate !== date && periodMovement(date, null, period)) {
      return [movement(date, 1), movement(voidDate, -1)];
    }

    return [];
  });
}

export async function queryPurchasedQuantitiesTx(tx: TezAccountTx, period: Required<Period>) {
  const org = period.organizationId;
  const receiptJournal = alias(journalEntries, 'receipt_journal');
  const lots = await tx.select({
    productId: stockLots.productId, qty: stockLots.qtyReceivedBase, date: stockLots.receivedDate, voidDate: journalEntries.entryDate,
  }).from(stockLots)
    .leftJoin(supplierBills, and(
      eq(supplierBills.organizationId, org), eq(stockLots.sourceDocType, 'VI'), eq(stockLots.sourceDocId, supplierBills.id)
    ))
    .leftJoin(goodsReceiptLines, and(eq(goodsReceiptLines.organizationId, org), eq(goodsReceiptLines.lotId, stockLots.id)))
    .leftJoin(receiptJournal, and(eq(receiptJournal.organizationId, org), eq(receiptJournal.id, goodsReceiptLines.journalEntryId)))
    .leftJoin(journalEntries, and(
      eq(journalEntries.organizationId, org),
      or(eq(journalEntries.id, supplierBills.voidedByJournalId), eq(journalEntries.id, receiptJournal.reversedByEntryId))
    ))
    .where(and(
      eq(stockLots.organizationId, org), inArray(stockLots.sourceDocType, ['VI', 'GRN']), lte(stockLots.receivedDate, period.toDate),
      or(gte(stockLots.receivedDate, period.fromDate), gte(journalEntries.entryDate, period.fromDate)),
    ));
  const purchased = new Map<string, number>();

  for (const lot of lots) {
    const qty = Number(lot.qty) * periodMovement(lot.date, lot.voidDate, period);

    purchased.set(lot.productId, (purchased.get(lot.productId) ?? 0) + qty);
  }

  return purchased;
}
