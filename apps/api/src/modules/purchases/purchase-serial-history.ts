import { and, eq, inArray, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {
  goodsReceiptLines, inventoryCostLayers, journalEntries, stockLots, supplierBills, type TezAccountTx,
} from '@tezaccount/db';
import { StateConflictError } from '../../infra/errors.js';
import { laterStockMovementsTx } from '../inventory/stock-restoration.js';

export async function requireAvailableSerialsTx(tx: TezAccountTx, lotIds: string[], receivedDate: string) {
  if (!lotIds.length) {
    return;
  }

  const incoming = alias(stockLots, 'incoming');
  const reversal = alias(journalEntries, 'intake_reversal');
  const layer = inventoryCostLayers;
  const prior = await tx.select({ id: layer.id, voidDate: reversal.entryDate }).from(stockLots)
    .innerJoin(incoming, and(
      eq(stockLots.organizationId, incoming.organizationId),
      sql`lower(btrim(${stockLots.serialNumber})) = lower(btrim(${incoming.serialNumber}))`
    ))
    .innerJoin(layer, eq(layer.lotId, stockLots.id))
    .leftJoin(supplierBills, and(eq(layer.sourceType, 'VI'), eq(layer.sourceId, supplierBills.id)))
    .leftJoin(goodsReceiptLines, eq(goodsReceiptLines.lotId, stockLots.id))
    .leftJoin(journalEntries, eq(journalEntries.id, goodsReceiptLines.journalEntryId))
    .leftJoin(reversal, eq(reversal.id, sql`coalesce(${supplierBills.voidedByJournalId}, ${journalEntries.reversedByEntryId})`))
    .where(and(inArray(incoming.id, lotIds), eq(stockLots.qtyRemainingBase, '0')));
  const later = await laterStockMovementsTx(tx, prior.map(row => row.id), receivedDate);

  if (prior.some(row => row.voidDate && row.voidDate > receivedDate) || later.some(row => !row.reversed)) {
    throw new StateConflictError('A serial number overlaps an earlier Stock Lot', 'SERIAL_RECEIPT_OVERLAP');
  }
}
