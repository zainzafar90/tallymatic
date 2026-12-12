import { and, eq, gt, inArray, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {
  claims, costLayerConsumptions, fulfillmentNotes, journalEntries, stockTransfers, type TezAccountTx,
} from '@tezaccount/db';
import { StateConflictError } from '../../infra/errors.js';
import { reservedQuantities } from './reversal-quantities.js';

export async function laterStockMovementsTx(tx: TezAccountTx, layerIds: string[], issueDate: string) {
  if (!layerIds.length) {
    return [];
  }

  const c = costLayerConsumptions;
  const reversal = alias(journalEntries, 'issue_reversal');
  const posted = sql<string>`coalesce(${c.effectiveDate}, ${stockTransfers.transferDate}, ${claims.claimDate},
    ${fulfillmentNotes.docDate}, ${journalEntries.entryDate}, (${c.createdAt} at time zone 'UTC')::date::text)`;
  const reversed = sql<string | null>`coalesce(${reversal.entryDate}, ${fulfillmentNotes.dispatchVoidedOn})`;

  return tx.select({
    id: c.costLayerId, quantity: c.qtyConsumedBase, posted, reversed,
  }).from(c)
    .leftJoin(journalEntries, eq(journalEntries.id, c.journalEntryId))
    .leftJoin(reversal, eq(reversal.id, journalEntries.reversedByEntryId))
    .leftJoin(fulfillmentNotes, and(eq(c.consumerType, 'GDN'), eq(fulfillmentNotes.id, c.consumerId)))
    .leftJoin(stockTransfers, and(eq(c.consumerType, 'TRF'), eq(stockTransfers.id, c.consumerId)))
    .leftJoin(claims, and(eq(c.consumerType, 'CLM'), eq(claims.id, c.consumerId)))
    .where(and(inArray(c.costLayerId, layerIds), or(gt(reversed, issueDate), gt(posted, issueDate))));
}

export async function reservedStockTx(tx: TezAccountTx, layerIds: string[], issueDate: string) {
  return reservedQuantities(issueDate, await laterStockMovementsTx(tx, layerIds, issueDate));
}

export async function requireRestoredStockTx(tx: TezAccountTx, layerIds: string[], voidDate: string) {
  const reserved = await reservedStockTx(tx, layerIds, voidDate);

  if (reserved.size) {
    throw new StateConflictError('Stock was still issued after the requested reversal date');
  }
}
