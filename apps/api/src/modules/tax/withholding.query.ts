import { and, eq, exists, gt, gte, inArray, lte, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { RunReportInput } from '@tezaccount/shared';
import { customers, journalEntries, salesReceipts, supplierPayments, suppliers, type TezAccountTx } from '@tezaccount/db';

export async function queryWithholdingTx(
  tx: TezAccountTx,
  side: 'supplier' | 'customer',
  period: Pick<RunReportInput, 'fromDate' | 'toDate' | 'partyId' | 'rateCode' | 'customerIds' | 'supplierIds' | 'branchId'>
    & { organizationId: string }
) {
  const { organizationId, fromDate, toDate } = period;
  const doc = side === 'supplier' ? supplierPayments : salesReceipts;
  const date = side === 'supplier' ? supplierPayments.paymentDate : salesReceipts.receiptDate;
  const partyId = side === 'supplier' ? supplierPayments.supplierId : salesReceipts.customerId;
  const party = side === 'supplier' ? suppliers : customers;
  const ids = side === 'supplier' ? period.supplierIds : period.customerIds;
  const posting = alias(journalEntries, 'settlement_posting');
  const rows = await tx.select({
    account: party.accountNumber, party: party.businessName, ntn: party.ntn,
    rateCode: side === 'supplier' ? supplierPayments.whtRateCode : sql<null>`null`,
    partyId, date, voucher: doc.voucherNo, cashMinor: doc.cashAmountMinor, whtMinor: doc.whtAmountMinor,
    status: doc.status, voidDate: journalEntries.entryDate, reversal: journalEntries.voucherNo,
  }).from(doc)
    .innerJoin(party, and(eq(party.organizationId, organizationId), eq(party.id, partyId)))
    .leftJoin(journalEntries, and(eq(journalEntries.organizationId, organizationId), eq(journalEntries.id, doc.voidedByJournalId)))
    .where(and(
      eq(doc.organizationId, organizationId), gt(doc.whtAmountMinor, 0n), inArray(doc.status, ['posted', 'voided']),
      period.branchId ? exists(tx.select({ id: posting.id }).from(posting).where(and(
        eq(posting.id, doc.journalEntryId), eq(posting.organizationId, organizationId), eq(posting.branchId, period.branchId)
      ))) : undefined,
      ids ? inArray(partyId, ids) : undefined,
      period.partyId ? eq(partyId, period.partyId) : undefined,
      side === 'supplier' && period.rateCode ? sql`upper(${supplierPayments.whtRateCode}) = ${period.rateCode.toUpperCase()}` : undefined,
      toDate ? lte(date, toDate) : undefined,
      fromDate ? or(gte(date, fromDate), gte(journalEntries.entryDate, fromDate)) : undefined,
    ));

  return rows.flatMap(({ date, voucher, cashMinor, whtMinor, status, voidDate, reversal, ...details }) => {
    if (status === 'voided' && (!voidDate || voidDate === date)) {
      return [];
    }

    const entries = [];

    if (!fromDate || date >= fromDate) {
      entries.push({ ...details, date, voucher, cashMinor, whtMinor });
    }

    if (status === 'voided' && voidDate && reversal && (!fromDate || voidDate >= fromDate) && (!toDate || voidDate <= toDate)) {
      entries.push({ ...details, date: voidDate, voucher: reversal, cashMinor: -cashMinor, whtMinor: -whtMinor });
    }

    return entries;
  });
}
