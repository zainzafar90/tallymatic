import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import {
  costLayerConsumptions,
  interUnitClearingEntries,
  inventoryCostLayers,
  invoiceUnitSlices,
  stockLots,
  type TezAccountTx,
} from '@tezaccount/db';
import { returnCostsTx } from '../inventory/return-cost.js';

export async function restoreFifoConsumptionsTx(
  tx: TezAccountTx,
  organizationId: string,
  consumerType: string,
  consumerId: string
): Promise<void> {
  const consumptions = await tx
    .select()
    .from(costLayerConsumptions)
    .where(
      and(
        eq(costLayerConsumptions.organizationId, organizationId),
        eq(costLayerConsumptions.consumerType, consumerType),
        eq(costLayerConsumptions.consumerId, consumerId)
      )
    )
    .orderBy(asc(costLayerConsumptions.costLayerId));

  if (!consumptions.length) {
    return;
  }

  const layers = await tx.select({ id: inventoryCostLayers.id, lotId: inventoryCostLayers.lotId })
    .from(inventoryCostLayers).where(and(
      eq(inventoryCostLayers.organizationId, organizationId),
      inArray(inventoryCostLayers.id, consumptions.map(row => row.costLayerId))
    )).orderBy(asc(inventoryCostLayers.id)).for('update');
  const lotByLayer = new Map(layers.map(row => [row.id, row.lotId]));

  await returnCostsTx(tx, consumptions);

  for (const c of consumptions) {
    const lotId = lotByLayer.get(c.costLayerId);

    await tx.update(inventoryCostLayers).set({
      qtyRemainingBase: sql`${inventoryCostLayers.qtyRemainingBase} + ${c.qtyConsumedBase}::numeric`,
      remainingCostMinor: sql`coalesce(${inventoryCostLayers.remainingCostMinor}, 0) + ${c.totalCostMinor}::bigint`,
    }).where(eq(inventoryCostLayers.id, c.costLayerId));

    if (lotId) {
      await tx.update(stockLots)
        .set({ qtyRemainingBase: sql`${stockLots.qtyRemainingBase} + ${c.qtyConsumedBase}::numeric` })
        .where(eq(stockLots.id, lotId));
    }
  }
}

export async function restoreAllocatedSlicesTx(
  tx: TezAccountTx,
  allocs: Array<{ documentId: string; businessUnitId: string; allocatedAmountMinor: bigint; allocatedTxnMinor?: bigint }>,
  sliceRows: Array<typeof invoiceUnitSlices.$inferSelect>
): Promise<void> {
  const bySliceKey = new Map<string, { base: bigint; txn: bigint }>();

  for (const alloc of allocs) {
    const key = `${alloc.documentId}::${alloc.businessUnitId}`;
    const prev = bySliceKey.get(key) ?? { base: 0n, txn: 0n };
    const txnVal = alloc.allocatedTxnMinor && alloc.allocatedTxnMinor > 0n ? alloc.allocatedTxnMinor : alloc.allocatedAmountMinor;

    bySliceKey.set(key, { base: prev.base + alloc.allocatedAmountMinor, txn: prev.txn + txnVal });
  }

  for (const [key, restored] of bySliceKey.entries()) {
    const [docId, unitId] = key.split('::');
    const sl = sliceRows.find((s) => s.documentId === docId && s.businessUnitId === unitId);

    if (sl && restored.base > 0n) {
      const nextPaid = sl.paidAmountMinor > restored.base ? sl.paidAmountMinor - restored.base : 0n;
      const remaining = sl.remainingAmountMinor + restored.base;
      const openingInvoice = sl.documentType === 'SI' && sl.originalTxnMinor > 0n;
      const nextPaidTxn = sl.paidTxnMinor > restored.txn ? sl.paidTxnMinor - restored.txn : 0n;
      const nextRemTxn = sl.originalTxnMinor > 0n ? sl.remainingTxnMinor + restored.txn : 0n;

      await tx
        .update(invoiceUnitSlices)
        .set({
          paidAmountMinor: nextPaid,
          remainingAmountMinor: remaining,
          paidTxnMinor: openingInvoice ? nextPaid : nextPaidTxn,
          remainingTxnMinor: openingInvoice ? remaining : nextRemTxn,
          updatedAt: new Date(),
        })
        .where(eq(invoiceUnitSlices.id, sl.id));
    }
  }
}

export async function reverseInterUnitClearingsTx(
  tx: TezAccountTx,
  params: {
    organizationId: string;
    sourceEntityType: string;
    sourceEntityId: string;
    voidSourceType: string;
    voidDate: string;
    reversalJournalId: string | null;
    voucherNo: string;
  }
): Promise<void> {
  const clearings = await tx
    .select()
    .from(interUnitClearingEntries)
    .where(
      and(
        eq(interUnitClearingEntries.organizationId, params.organizationId),
        eq(interUnitClearingEntries.sourceEntityType, params.sourceEntityType),
        eq(interUnitClearingEntries.sourceEntityId, params.sourceEntityId)
      )
    );

  if (clearings.length === 0) {
    return;
  }

  await tx.insert(interUnitClearingEntries).values(
    clearings.map((c) => ({
      organizationId: params.organizationId,
      entryDate: params.voidDate,
      reason: 'void_reversal',
      fromUnitId: c.toUnitId,
      toUnitId: c.fromUnitId,
      amountMinor: c.amountMinor,
      sourceEntityType: params.voidSourceType,
      sourceEntityId: params.sourceEntityId,
      journalEntryId: params.reversalJournalId,
      notes: `Void ${params.voucherNo}`,
    }))
  );
}
