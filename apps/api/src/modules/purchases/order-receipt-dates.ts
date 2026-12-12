import { and, eq, gt, inArray, isNull, notExists, or } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {
  goodsReceiptLines, inventoryCostLayers, journalEntries, purchaseBillAllocations, supplierBills, type TezAccountTx,
} from '@tezaccount/db';
import { toMinor } from '@tezaccount/shared';
import { StateConflictError } from '../../infra/errors.js';
import { reservedQuantities } from '../inventory/reversal-quantities.js';
import type { LockedOrder, OrderChange } from './purchase-order-progress.js';

async function legacyReceiptsTx(tx: TezAccountTx, order: LockedOrder, ids: string[], date: string) {
  const allocated = tx.select({ id: purchaseBillAllocations.billId }).from(purchaseBillAllocations)
    .where(eq(purchaseBillAllocations.billId, supplierBills.id));
  const older = await tx.select({
    product: inventoryCostLayers.productId, quantity: inventoryCostLayers.qtyInBase,
    posted: supplierBills.billDate, reversed: journalEntries.entryDate,
  }).from(supplierBills)
    .innerJoin(inventoryCostLayers, and(eq(inventoryCostLayers.sourceType, 'VI'), eq(inventoryCostLayers.sourceId, supplierBills.id)))
    .leftJoin(journalEntries, eq(journalEntries.id, supplierBills.voidedByJournalId))
    .where(and(eq(supplierBills.sourcePoId, order.po.id), notExists(allocated),
      or(gt(supplierBills.billDate, date), gt(journalEntries.entryDate, date))));
  const selected = new Set(ids);

  return older.flatMap(row => {
    const matches = order.lines.filter(line => line.productId === row.product);

    if (!matches.some(line => selected.has(line.id))) {
      return [];
    }

    if (matches.length !== 1 || !matches[0]) {
      throw new StateConflictError('Cannot identify a unique Purchase Order line for an earlier Supplier Bill');
    }

    return [{ ...row, id: matches[0].id }];
  });
}

export async function reservedOrderQuantitiesTx(tx: TezAccountTx, order: LockedOrder, ids: string[], date: string) {
  const reversal = alias(journalEntries, 'receipt_reversal');
  const receipts = await tx.select({
    id: goodsReceiptLines.orderLineId, quantity: goodsReceiptLines.qtyBase,
    posted: journalEntries.entryDate, reversed: reversal.entryDate,
  }).from(goodsReceiptLines)
    .innerJoin(journalEntries, eq(journalEntries.id, goodsReceiptLines.journalEntryId))
    .leftJoin(reversal, eq(reversal.id, journalEntries.reversedByEntryId))
    .where(and(inArray(goodsReceiptLines.orderLineId, ids),
      or(gt(journalEntries.entryDate, date), gt(reversal.entryDate, date))));
  const direct = await tx.select({
    id: purchaseBillAllocations.orderLineId, quantity: purchaseBillAllocations.qtyBase,
    posted: supplierBills.billDate, reversed: journalEntries.entryDate,
  }).from(purchaseBillAllocations)
    .innerJoin(supplierBills, eq(supplierBills.id, purchaseBillAllocations.billId))
    .leftJoin(journalEntries, eq(journalEntries.id, supplierBills.voidedByJournalId))
    .where(and(inArray(purchaseBillAllocations.orderLineId, ids), isNull(purchaseBillAllocations.receiptLineId),
      or(gt(supplierBills.billDate, date), gt(journalEntries.entryDate, date))));

  const legacy = await legacyReceiptsTx(tx, order, ids, date);

  return reservedQuantities(date, [...receipts, ...direct, ...legacy]);
}

export async function requireOpenOrderQuantityTx(
  tx: TezAccountTx, order: LockedOrder, changes: OrderChange[], date: string
) {
  const incoming = new Map<string, bigint>();

  for (const change of changes) {
    incoming.set(change.orderLineId, (incoming.get(change.orderLineId) ?? 0n) + toMinor(change.received, 4));
  }

  const reserved = await reservedOrderQuantitiesTx(tx, order, [...incoming.keys()], date);

  for (const line of order.lines) {
    const pending = reserved.get(line.id);
    const qty = incoming.get(line.id);

    if (pending && qty && qty + pending + toMinor(line.qtyReceivedBase, 4) > toMinor(line.qtyOrderedBase, 4)) {
      throw new StateConflictError('Purchase Order quantity was still received on the requested date');
    }
  }
}
