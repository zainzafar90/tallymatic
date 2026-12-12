import { matchesSelection } from './report-selection.js';
import { and, eq } from 'drizzle-orm';
import {
  claims,
  costLayerConsumptions,
  fulfillmentNotes,
  goodsReceiptLines,
  inventoryCostLayers,
  journalEntries,
  landedCosts,
  stockTransfers,
  supplierBills,
  type TezAccountTx,
} from '@tezaccount/db';
import { tryFastCurrentStockLayersTx } from './historical-fastpath.helper.js';

export interface StockScope {
  productId?: string;
  productIds?: string[];
  warehouseId?: string;
  serialNumber?: string;
}

export interface HistoricalLayer {
  id: string;
  productId: string;
  warehouseId: string;
  lotId: string | null;
  sourceType: string;
  layerDate: string;
  qtyAsOf: number;
  unitTotalMinor: bigint;
  valuationMinor: bigint;
}

interface LndAllocEntry {
  layerId: string;
  inventoryCapitalizedMinor: string;
  addedPerUnitMinor?: string;
}

export async function reconstructHistoricalLayersTx(
  tx: TezAccountTx,
  orgId: string,
  asOfDate: string,
  scope: StockScope = {}
): Promise<HistoricalLayer[]> {
  const fastLayers = await tryFastCurrentStockLayersTx(tx, orgId, asOfDate, scope);

  if (fastLayers) {
    return fastLayers;
  }

  const [layers, consumptions, jeRows, gdnRows, trfRows, claimRows, billRows, lndRows, grnRows] = await Promise.all([
    tx.select().from(inventoryCostLayers).where(and(
      eq(inventoryCostLayers.organizationId, orgId),
      matchesSelection(inventoryCostLayers.productId, scope.productId, scope.productIds),
      scope.warehouseId ? eq(inventoryCostLayers.warehouseId, scope.warehouseId) : undefined
    )),
    tx.select().from(costLayerConsumptions).where(eq(costLayerConsumptions.organizationId, orgId)),
    tx.select({
      id: journalEntries.id, entryDate: journalEntries.entryDate,
      status: journalEntries.status, reversedByEntryId: journalEntries.reversedByEntryId,
    }).from(journalEntries).where(eq(journalEntries.organizationId, orgId)),
    tx.select({
      id: fulfillmentNotes.id, docDate: fulfillmentNotes.docDate, status: fulfillmentNotes.status, voidDate: fulfillmentNotes.dispatchVoidedOn,
    }).from(fulfillmentNotes).where(eq(fulfillmentNotes.organizationId, orgId)),
    tx.select({ id: stockTransfers.id, transferDate: stockTransfers.transferDate }).from(stockTransfers).where(eq(stockTransfers.organizationId, orgId)),
    tx.select({ id: claims.id, claimDate: claims.claimDate }).from(claims).where(eq(claims.organizationId, orgId)),
    tx.select({ id: supplierBills.id, status: supplierBills.status, voidedByJournalId: supplierBills.voidedByJournalId }).from(supplierBills).where(eq(supplierBills.organizationId, orgId)),
    tx.select({ date: landedCosts.date, allocationsJson: landedCosts.allocationsJson }).from(landedCosts).where(eq(landedCosts.organizationId, orgId)),
    tx.select({
      lotId: goodsReceiptLines.lotId, journalId: goodsReceiptLines.journalEntryId, amountMinor: goodsReceiptLines.amountMinor,
    }).from(goodsReceiptLines).where(eq(goodsReceiptLines.organizationId, orgId)),
  ]);

  const receiptByLot = new Map(grnRows.map(r => [r.lotId, r]));
  const jeById = new Map(jeRows.map((j) => [j.id, j]));
  const gdnById = new Map(gdnRows.map((g) => [g.id, g]));
  const trfDateById = new Map(trfRows.map((t) => [t.id, t.transferDate]));
  const claimDateById = new Map(claimRows.map((cl) => [cl.id, cl.claimDate]));
  const billById = new Map(billRows.map((b) => [b.id, b]));

  const deltaQtyByLayer = new Map<string, number>();
  const deltaCostByLayer = new Map<string, bigint>();
  const addDelta = (layerId: string, dQty: number, dCost: bigint) => {
    deltaQtyByLayer.set(layerId, (deltaQtyByLayer.get(layerId) ?? 0) + dQty);
    deltaCostByLayer.set(layerId, (deltaCostByLayer.get(layerId) ?? 0n) + dCost);
  };

  for (const c of consumptions) {
    const qty = Number(c.qtyConsumedBase);
    const je = c.journalEntryId ? jeById.get(c.journalEntryId) : undefined;
    const gdn = c.consumerType === 'GDN' ? gdnById.get(c.consumerId) : undefined;
    const cDate = c.effectiveDate ??
      (c.consumerType === 'TRF' ? trfDateById.get(c.consumerId) : undefined) ??
      (c.consumerType === 'CLM' ? claimDateById.get(c.consumerId) : undefined) ??
      gdn?.docDate ??
      je?.entryDate ??
      c.createdAt.toISOString().slice(0, 10);

    /* Cancelled GDN or reversed JE was already restored to live qtyRemainingBase */
    const revDate = je?.reversedByEntryId ? jeById.get(je.reversedByEntryId)?.entryDate : gdn?.voidDate;
    const isRestored = Boolean(revDate) || je?.status === 'reversed' || gdn?.status === 'cancelled';

    if (isRestored) {
      if (revDate && cDate <= asOfDate && asOfDate < revDate) {
        addDelta(c.costLayerId, -qty, -c.totalCostMinor);
      }

      continue;
    }

    if (cDate > asOfDate) {
      addDelta(c.costLayerId, qty, c.totalCostMinor);
    }
  }

  /* Reverse landed cost capitalizations posted AFTER asOfDate */
  const postLndCostByLayer = new Map<string, bigint>();
  const postLndUnitByLayer = new Map<string, bigint>();

  for (const lnd of lndRows) {
    if (lnd.date <= asOfDate || !Array.isArray(lnd.allocationsJson)) {
      continue;
    }

    for (const alloc of lnd.allocationsJson as LndAllocEntry[]) {
      postLndCostByLayer.set(alloc.layerId, (postLndCostByLayer.get(alloc.layerId) ?? 0n) + BigInt(alloc.inventoryCapitalizedMinor ?? '0'));
      postLndUnitByLayer.set(alloc.layerId, (postLndUnitByLayer.get(alloc.layerId) ?? 0n) + BigInt(alloc.addedPerUnitMinor ?? '0'));
    }
  }

  const out: HistoricalLayer[] = [];

  for (const l of layers) {
    const effectiveExistDate = l.sourceType === 'TRF' && l.sourceId ? (trfDateById.get(l.sourceId) ?? l.layerDate) : l.layerDate;

    if (effectiveExistDate > asOfDate) {
      continue;
    }

    const rawUnit = l.unitCostMinor + l.landedCostPerUnitMinor;
    const postUnitAdj = postLndUnitByLayer.get(l.id) ?? 0n;
    const unitTotal = rawUnit > postUnitAdj ? rawUnit - postUnitAdj : l.unitCostMinor;
    let baseRemQty = Number(l.qtyRemainingBase);
    let baseRemCost =
      l.remainingCostMinor !== null && l.remainingCostMinor !== undefined
        ? l.remainingCostMinor
        : (BigInt(Math.round(baseRemQty * 10_000)) * rawUnit + 5000n) / 10_000n;

    /* Voided VI layer: alive on asOfDate iff voided AFTER asOfDate */
    if (l.sourceType === 'VI' && l.sourceId) {
      const bill = billById.get(l.sourceId);

      if (bill?.status === 'voided') {
        const vDate = bill.voidedByJournalId ? jeById.get(bill.voidedByJournalId)?.entryDate : undefined;

        if (!vDate || vDate <= asOfDate) {
          continue;
        }

        baseRemQty = Number(l.qtyInBase);
        baseRemCost = (BigInt(Math.round(baseRemQty * 10_000)) * unitTotal + 5000n) / 10_000n;
      }
    }

    if (l.sourceType === 'GRN' && l.lotId) {
      const receipt = receiptByLot.get(l.lotId);
      const reversalId = receipt && jeById.get(receipt.journalId)?.reversedByEntryId;

      if (reversalId) {
        const voidDate = jeById.get(reversalId)?.entryDate;

        if (!voidDate || voidDate <= asOfDate) {
          continue;
        }

        baseRemQty = Number(l.qtyInBase);
        baseRemCost = receipt.amountMinor;
      }
    }

    const qtyAsOf = Number((baseRemQty + (deltaQtyByLayer.get(l.id) ?? 0)).toFixed(4));
    const postLndCost = postLndCostByLayer.get(l.id) ?? 0n;
    const rawVal = baseRemCost + (deltaCostByLayer.get(l.id) ?? 0n) - postLndCost;
    const valuationMinor = rawVal > 0n ? rawVal : 0n;

    if (qtyAsOf > 0) {
      out.push({
        id: l.id, productId: l.productId, warehouseId: l.warehouseId, lotId: l.lotId,
        sourceType: l.sourceType, layerDate: l.layerDate, qtyAsOf, unitTotalMinor: unitTotal, valuationMinor,
      });
    }
  }

  return out;
}
