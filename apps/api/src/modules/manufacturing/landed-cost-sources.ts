import { and, asc, eq, exists, gt, inArray, isNull, notInArray, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {
  costLayerConsumptions as usage, fulfillmentNotes, inventoryCostLayers as layer,
  journalEntries, supplierBills, type TezAccountTx,
} from '@tezaccount/db';
import { DomainError, NotFoundError, StateConflictError } from '../../infra/errors.js';
import { availableByDate } from '../inventory/stock-availability.js';

function voidedPurchaseSource(tx: TezAccountTx) {
  const bill = tx.select({ id: supplierBills.id }).from(supplierBills)
    .where(and(eq(supplierBills.id, layer.sourceId), eq(supplierBills.status, 'voided')));
  const receipt = tx.select({ id: fulfillmentNotes.id }).from(fulfillmentNotes)
    .where(and(eq(fulfillmentNotes.id, layer.sourceId), eq(fulfillmentNotes.status, 'voided')));

  return or(and(eq(layer.sourceType, 'VI'), exists(bill)), and(eq(layer.sourceType, 'GRN'), exists(receipt)));
}

function unsupportedMovement(tx: TezAccountTx, date: string) {
  const reversal = alias(journalEntries, 'sale_reversal');

  /* Only sold units qualify for COGS catch-up. */
  return exists(tx.select({ id: usage.id }).from(usage)
    .leftJoin(journalEntries, eq(journalEntries.id, usage.journalEntryId))
    .leftJoin(reversal, eq(reversal.id, journalEntries.reversedByEntryId))
    .leftJoin(fulfillmentNotes, and(eq(usage.consumerType, 'GDN'), eq(fulfillmentNotes.id, usage.consumerId)))
    .where(and(eq(usage.organizationId, layer.organizationId), eq(usage.costLayerId, layer.id), or(
      notInArray(usage.consumerType, ['SI', 'GDN']),
      and(isNull(usage.journalEntryId), isNull(fulfillmentNotes.dispatchVoidedOn)),
      gt(journalEntries.entryDate, date), gt(reversal.entryDate, date),
      gt(fulfillmentNotes.docDate, date), gt(fulfillmentNotes.dispatchVoidedOn, date)
    ))));
}

export function landedCostBlocker(tx: TezAccountTx, date: string) {
  return sql<'voided' | 'future' | 'movement' | null>`CASE
    WHEN ${voidedPurchaseSource(tx)} THEN 'voided'
    WHEN NOT (${availableByDate(tx, date)}) THEN 'future'
    WHEN ${unsupportedMovement(tx, date)} THEN 'movement'
  END`;
}

export async function lockLandedCostLayersTx(tx: TezAccountTx, organizationId: string, ids: string[], date: string) {
  const targets = and(eq(layer.organizationId, organizationId), inArray(layer.id, ids));
  const layers = await tx.select().from(layer).where(targets).orderBy(asc(layer.id)).for('update');

  if (layers.length !== ids.length) {
    throw new NotFoundError('One or more target cost layers were not found');
  }

  /* Recheck sources after acquiring all layer locks. */
  const blockers = await tx.select({ reason: landedCostBlocker(tx, date) }).from(layer).where(targets);

  for (const { reason } of blockers) {
    if (reason === 'voided') {
      throw new StateConflictError('Cannot allocate Landed Costs to a voided purchase', 'VOIDED_COST_LAYER');
    }

    if (reason === 'future') {
      throw new DomainError('Landed Costs cannot predate arrival in the Warehouse', 400, 'COST_BEFORE_ARRIVAL');
    }

    if (reason === 'movement') {
      throw new StateConflictError('Choose a layer without transfers, non-sale issues or later movements', 'UNSUPPORTED_LAYER_MOVEMENT');
    }
  }

  return layers;
}
