import { and, asc, eq } from 'drizzle-orm';
import {
  costLayerConsumptions,
  interUnitClearingEntries,
  inventoryCostLayers,
  invoiceUnitSlices,
  stockLots,
  type TallymaticTx,
} from '@tallymatic/db';

export async function restoreFifoConsumptionsTx(
  tx: TallymaticTx,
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

  for (const c of consumptions) {
    const [layer] = await tx
      .select()
      .from(inventoryCostLayers)
      .where(and(eq(inventoryCostLayers.id, c.costLayerId), eq(inventoryCostLayers.organizationId, organizationId)))
      .for('update');

    if (layer) {
      const nextQty = (Number(layer.qtyRemainingBase) + Number(c.qtyConsumedBase)).toFixed(4);
      const nextCost = (layer.remainingCostMinor ?? 0n) + c.totalCostMinor;

      await tx
        .update(inventoryCostLayers)
        .set({ qtyRemainingBase: nextQty, remainingCostMinor: nextCost })
        .where(eq(inventoryCostLayers.id, layer.id));

      if (layer.lotId) {
        const [lot] = await tx.select().from(stockLots).where(eq(stockLots.id, layer.lotId)).for('update');

        if (lot) {
          const lotNext = (Number(lot.qtyRemainingBase) + Number(c.qtyConsumedBase)).toFixed(4);

          await tx.update(stockLots).set({ qtyRemainingBase: lotNext }).where(eq(stockLots.id, lot.id));
        }
      }
    }
  }
}

export async function restoreAllocatedSlicesTx(
  tx: TallymaticTx,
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
      const nextPaidTxn = sl.paidTxnMinor > restored.txn ? sl.paidTxnMinor - restored.txn : 0n;
      const nextRemTxn = sl.originalTxnMinor > 0n ? sl.remainingTxnMinor + restored.txn : 0n;

      await tx
        .update(invoiceUnitSlices)
        .set({
          paidAmountMinor: nextPaid,
          remainingAmountMinor: sl.remainingAmountMinor + restored.base,
          paidTxnMinor: nextPaidTxn,
          remainingTxnMinor: nextRemTxn,
          updatedAt: new Date(),
        })
        .where(eq(invoiceUnitSlices.id, sl.id));
    }
  }
}

export async function reverseInterUnitClearingsTx(
  tx: TallymaticTx,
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
