import { and, eq, inArray, isNotNull, isNull, lte, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {
  journalEntries as entry, receiptUnitAllocations as alloc, salesReceipts as receipt, supplierPayments as payment, type TezAccountTx,
} from '@tezaccount/db';

export async function cashSettlementDatesTx(tx: TezAccountTx, org: string, toDate?: string) {
  const reversal = alias(entry, 'settlement_reversal');
  const applied = sql<string>`coalesce(nullif(split_part(${alloc.allocationMode}, '@', 2), ''), ${receipt.receiptDate})`;
  const link = {
    settlementType: alloc.settlementType, documentId: alloc.documentId, businessUnitId: alloc.businessUnitId,
    allocatedAmountMinor: alloc.allocatedAmountMinor, reversed: reversal.entryDate,
  };
  const receipts = await tx.select({ ...link, applied }).from(alloc)
    .innerJoin(receipt, and(eq(receipt.organizationId, org), eq(receipt.id, alloc.settlementId)))
    .leftJoin(reversal, and(eq(reversal.organizationId, org), eq(reversal.id, receipt.voidedByJournalId)))
    .where(and(
      eq(alloc.organizationId, org), eq(alloc.settlementType, 'SR'),
      or(eq(receipt.status, 'posted'), and(eq(receipt.status, 'voided'), isNotNull(reversal.id))),
      toDate ? lte(applied, toDate) : undefined
    ));
  const payments = await tx.select({ ...link, applied: payment.paymentDate }).from(alloc)
    .innerJoin(payment, and(eq(payment.organizationId, org), eq(payment.id, alloc.settlementId)))
    .leftJoin(reversal, and(eq(reversal.organizationId, org), eq(reversal.id, payment.voidedByJournalId)))
    .where(and(
      eq(alloc.organizationId, org), eq(alloc.settlementType, 'VP'),
      or(eq(payment.status, 'posted'), and(eq(payment.status, 'voided'), isNotNull(reversal.id))),
      toDate ? lte(payment.paymentDate, toDate) : undefined
    ));
  const journals = await tx.select({ ...link, applied: entry.entryDate }).from(alloc)
    .innerJoin(entry, and(eq(entry.organizationId, org), eq(entry.id, alloc.settlementId)))
    .leftJoin(reversal, and(eq(reversal.organizationId, org), eq(reversal.id, entry.reversedByEntryId)))
    .where(and(
      eq(alloc.organizationId, org), isNull(entry.reversalOfEntryId),
      or(eq(entry.status, 'posted'), and(eq(entry.status, 'reversed'), isNotNull(reversal.id))),
      or(
        and(inArray(alloc.settlementType, ['CN_AR', 'CN_AP']), eq(entry.voucherType, 'CN')),
        and(eq(alloc.settlementType, 'RSR_SC'), eq(entry.voucherType, 'RSR'))
      ),
      toDate ? lte(entry.entryDate, toDate) : undefined
    ));

  return [...receipts, ...payments, ...journals];
}
