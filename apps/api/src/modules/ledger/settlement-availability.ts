import { and, eq, gt, inArray, or, sql } from 'drizzle-orm';
import { allocateLumpSumAcrossInvoices, type OpenInvoiceForFifo } from '@tezaccount/accounting-core';
import {
  invoiceUnitSlices, journalEntries, receiptUnitAllocations, salesReceipts, supplierPayments, type TezAccountTx,
} from '@tezaccount/db';
import { StateConflictError } from '../../infra/errors.js';
import { reservedAmounts } from './reversal-balances.js';
import { assertOpeningDatesTx, eligibleTargetsTx } from './settlement-opening.js';
import { laterReductionsTx } from './settlement-reductions.js';

type DocumentType = 'SI' | 'VI';

async function laterSettlementsTx(tx: TezAccountTx, type: DocumentType, documentIds: string[], date: string) {
  const a = receiptUnitAllocations;
  const slice = invoiceUnitSlices;
  const settlement = type === 'SI' ? salesReceipts : supplierPayments;
  const posted = type === 'SI'
    ? sql<string>`coalesce(nullif(split_part(${a.allocationMode}, '@', 2), ''), ${salesReceipts.receiptDate})`
    : sql<string>`${supplierPayments.paymentDate}`;
  const reversed = journalEntries.entryDate;

  return tx.select({
    id: slice.id, documentId: slice.documentId, unitId: slice.businessUnitId, posted, reversed,
    amount: a.allocatedAmountMinor, txn: a.allocatedTxnMinor,
    remaining: slice.remainingAmountMinor, remainingTxn: slice.remainingTxnMinor,
  }).from(a)
    .innerJoin(settlement, eq(settlement.id, a.settlementId))
    .innerJoin(slice, and(
      eq(slice.documentType, type), eq(slice.documentId, a.documentId), eq(slice.businessUnitId, a.businessUnitId)
    ))
    .leftJoin(journalEntries, eq(journalEntries.id, settlement.voidedByJournalId))
    .where(and(
      eq(a.settlementType, type === 'SI' ? 'SR' : 'VP'), inArray(a.documentId, documentIds),
      or(gt(posted, date), gt(reversed, date))
    ));
}

async function reservationsTx(tx: TezAccountTx, type: DocumentType, documentIds: string[], date: string) {
  const rows = await laterSettlementsTx(tx, type, documentIds, date);
  const restored = [...new Set(rows.filter(row => row.reversed && row.reversed > date).map(row => row.id))];

  if (!restored.length) {
    return;
  }

  const movements = [...rows, ...await laterReductionsTx(tx, type, restored, date)];
  const base = reservedAmounts(date, movements);
  const txn = type === 'VI'
    ? reservedAmounts(date, movements.map(row => ({ ...row, amount: row.txn || row.amount })))
    : null;

  return { rows, base, txn };
}

function unavailable(): never {
  throw new StateConflictError(
    'This balance is still allocated until a later settlement reversal. Use the reversal date or reduce the amount.',
    'SETTLEMENT_BALANCE_UNAVAILABLE'
  );
}

export async function allocateAvailableTx(
  tx: TezAccountTx, type: DocumentType, date: string, candidates: OpenInvoiceForFifo[], amount: bigint,
  mode: 'pro_rata' | 'priority_waterfall', foreign = false
) {
  const docs = await eligibleTargetsTx(tx, type, candidates, date);
  const reservations = docs.length ? await reservationsTx(tx, type, docs.map(doc => doc.invoiceId), date) : undefined;
  const amounts = foreign ? reservations?.txn : reservations?.base;

  if (!reservations || !amounts?.size) {
    return allocateLumpSumAcrossInvoices(docs, amount, mode);
  }

  const reserved = new Map(reservations.rows.map(row => [row.documentId + ':' + row.unitId, amounts.get(row.id) ?? 0n]));
  const eligible = docs.map(doc => ({
    ...doc,
    slices: doc.slices.map(slice => {
      const held = reserved.get(doc.invoiceId + ':' + slice.businessUnitId) ?? 0n;
      const remainingAmountMinor = slice.remainingAmountMinor - held;

      if (remainingAmountMinor < 0n) {
        unavailable();
      }

      return { ...slice, remainingAmountMinor };
    }),
  }));
  const result = allocateLumpSumAcrossInvoices(eligible, amount, mode);

  /* Persist current balances after historical allocation. */
  for (const { invoiceId, allocation } of result.perInvoice) {
    for (const slice of allocation.updatedSlices) {
      slice.remainingAmountMinor += reserved.get(invoiceId + ':' + slice.businessUnitId) ?? 0n;
    }

    for (const item of allocation.allocations) {
      item.remainingAfterMinor += reserved.get(invoiceId + ':' + item.businessUnitId) ?? 0n;
    }
  }

  return result;
}

/* Check locked slices after applying the allocation. */
export async function assertSettlementAvailableTx(tx: TezAccountTx, type: DocumentType, documentIds: string[], date: string) {
  if (!documentIds.length) {
    return;
  }

  await assertOpeningDatesTx(tx, type, documentIds, date);

  const reservations = await reservationsTx(tx, type, documentIds, date);

  if (!reservations) {
    return;
  }

  const { rows, base, txn } = reservations;

  for (const row of rows) {
    if ((base.get(row.id) ?? 0n) > row.remaining || (txn?.get(row.id) ?? 0n) > row.remainingTxn) {
      unavailable();
    }
  }
}

export async function assertSettlementsReversedTx(tx: TezAccountTx, type: DocumentType, documentId: string, voidDate: string) {
  const rows = await laterSettlementsTx(tx, type, [documentId], voidDate);

  if (rows.some(row => row.reversed && row.reversed > voidDate)) {
    throw new StateConflictError('Void date cannot precede a linked settlement reversal', 'VOID_BEFORE_SETTLEMENT_REVERSAL');
  }
}
