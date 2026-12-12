import { and, eq, gt, gte, lte, or } from 'drizzle-orm';
import { journalEntries, salesReceipts, supplierPayments, type TezAccountTx } from '@tezaccount/db';

export async function queryWithholdingTx(
  tx: TezAccountTx,
  side: 'supplier' | 'customer',
  period: { fromDate?: string; toDate?: string }
) {
  const { fromDate, toDate } = period;
  const doc = side === 'supplier' ? supplierPayments : salesReceipts;
  const date = side === 'supplier' ? supplierPayments.paymentDate : salesReceipts.receiptDate;
  const partyId = side === 'supplier' ? supplierPayments.supplierId : salesReceipts.customerId;
  const rows = await tx.select({
    partyId, date, voucher: doc.voucherNo, cashMinor: doc.cashAmountMinor, whtMinor: doc.whtAmountMinor,
    status: doc.status, voidDate: journalEntries.entryDate, reversal: journalEntries.voucherNo,
  }).from(doc)
    .leftJoin(journalEntries, eq(journalEntries.id, doc.voidedByJournalId))
    .where(and(
      gt(doc.whtAmountMinor, 0n),
      toDate ? lte(date, toDate) : undefined,
      fromDate ? or(gte(date, fromDate), gte(journalEntries.entryDate, fromDate)) : undefined,
    ));

  return rows.flatMap(({ partyId, date, voucher, cashMinor, whtMinor, status, voidDate, reversal }) => {
    if (status === 'voided' && (!voidDate || voidDate === date)) {
      return [];
    }

    const entries = [];

    if (!fromDate || date >= fromDate) {
      entries.push({ partyId, date, voucher, cashMinor, whtMinor });
    }

    if (status === 'voided' && voidDate && reversal && (!fromDate || voidDate >= fromDate) && (!toDate || voidDate <= toDate)) {
      entries.push({ partyId, date: voidDate, voucher: reversal, cashMinor: -cashMinor, whtMinor: -whtMinor });
    }

    return entries;
  });
}
