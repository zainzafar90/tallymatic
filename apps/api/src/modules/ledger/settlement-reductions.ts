import { and, eq, gt, inArray, sql } from 'drizzle-orm';
import {
  accounts, auditLogs, claims, invoiceUnitSlices as slices, journalEntries, journalLines,
  lettersOfCredit, receiptUnitAllocations as allocations, salesInvoiceLines, supplierBills, type TezAccountTx,
} from '@tezaccount/db';
import { NOMINAL_CODES } from './nominal-codes.js';

interface Reduction {
  id: string;
  posted: string;
  amount: bigint;
  txn?: bigint;
  reversed: null;
}

function laterCreditsTx(tx: TezAccountTx, ids: string[], date: string) {
  const unapplied = sql`${auditLogs.diffJson}->'unappliedByUnit'->>(${slices.businessUnitId}::text)`;

  return tx.select({
    id: slices.id, posted: journalEntries.entryDate,
    amount: sql`${journalLines.creditBaseMinor} - coalesce((${unapplied})::bigint, 0)`.mapWith(BigInt),
  }).from(slices)
    .innerJoin(salesInvoiceLines, eq(salesInvoiceLines.invoiceId, slices.documentId))
    .innerJoin(auditLogs, and(
      eq(auditLogs.eventType, 'post'), eq(auditLogs.entityType, 'sales_credit'),
      sql`${salesInvoiceLines.id}::text = ${auditLogs.diffJson}->'sourceLines'->0->>'sourceLineId'`
    ))
    .innerJoin(journalEntries, and(
      eq(journalEntries.sourceEntityId, auditLogs.entityId), eq(journalEntries.sourceEntityType, 'sales_credit')
    ))
    .innerJoin(journalLines, and(eq(journalLines.journalEntryId, journalEntries.id), eq(journalLines.businessUnitId, slices.businessUnitId)))
    .innerJoin(accounts, eq(accounts.id, journalLines.accountId))
    .where(and(inArray(slices.id, ids), gt(journalEntries.entryDate, date), eq(accounts.code, NOMINAL_CODES.DEBTORS)));
}

function laterClaimsTx(tx: TezAccountTx, ids: string[], date: string) {
  const surplus = sql`case when ${claims.businessUnitId} = ${slices.businessUnitId}
    then coalesce(${claims.customerCreditLeftoverMinor}, 0) else 0 end`;

  return tx.select({
    id: slices.id, posted: claims.claimDate,
    amount: sql`sum(${journalLines.creditBaseMinor}) - ${surplus}`.mapWith(BigInt),
  }).from(slices)
    .innerJoin(claims, eq(claims.sourceInvoiceId, slices.documentId))
    .innerJoin(journalLines, and(eq(journalLines.journalEntryId, claims.journalEntryId), eq(journalLines.businessUnitId, slices.businessUnitId)))
    .innerJoin(accounts, eq(accounts.id, journalLines.accountId))
    .where(and(inArray(slices.id, ids), gt(claims.claimDate, date), eq(accounts.code, NOMINAL_CODES.DEBTORS)))
    .groupBy(slices.id, claims.id);
}

function laterLcUtilizationsTx(tx: TezAccountTx, ids: string[], date: string) {
  return tx.select({
    id: slices.id, posted: journalEntries.entryDate, amount: journalLines.debitBaseMinor, txn: journalLines.debitTxnMinor,
  }).from(slices)
    .innerJoin(lettersOfCredit, eq(lettersOfCredit.linkedBillId, slices.documentId))
    .innerJoin(journalEntries, and(eq(journalEntries.reference, lettersOfCredit.lcNumber), eq(journalEntries.voucherType, 'LC')))
    .innerJoin(journalLines, and(eq(journalLines.journalEntryId, journalEntries.id), eq(journalLines.businessUnitId, slices.businessUnitId)))
    .innerJoin(accounts, eq(accounts.id, journalLines.accountId))
    .where(and(inArray(slices.id, ids), gt(journalEntries.entryDate, date), eq(accounts.code, NOMINAL_CODES.TRADE_CREDITORS)));
}

export async function laterReductionsTx(tx: TezAccountTx, type: 'SI' | 'VI', ids: string[], date: string): Promise<Reduction[]> {
  const posted = sql<string>`coalesce(${supplierBills.billDate}, ${journalEntries.entryDate})`;
  const kinds = type === 'SI' ? ['SC_OFFSET', 'CN_AR'] : ['VC', 'CN_AP'];
  const direct = await tx.select({
    id: slices.id, posted, amount: allocations.allocatedAmountMinor, txn: allocations.allocatedTxnMinor,
  }).from(slices)
    .innerJoin(allocations, and(eq(allocations.documentId, slices.documentId), eq(allocations.businessUnitId, slices.businessUnitId)))
    .leftJoin(supplierBills, and(eq(allocations.settlementType, 'VC'), eq(supplierBills.id, allocations.settlementId)))
    .leftJoin(journalEntries, eq(journalEntries.id, allocations.settlementId))
    .where(and(inArray(slices.id, ids), inArray(allocations.settlementType, kinds), gt(posted, date)));
  const others = type === 'SI'
    ? [...await laterCreditsTx(tx, ids, date), ...await laterClaimsTx(tx, ids, date)]
    : await laterLcUtilizationsTx(tx, ids, date);

  return [...direct, ...others].map(row => ({ ...row, reversed: null }));
}
