import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { getAllowedEvents, goodsReceiptMachine, type GoodsReceiptStatus } from '@tezaccount/accounting-core';
import {
  fulfillmentNotes, goodsReceiptLines, inventoryCostLayers, journalEntries, purchaseBillAllocations,
  stockLots, supplierBills, withTenantTx, type TezAccountDb, type TezAccountTx,
} from '@tezaccount/db';
import { NotFoundError } from '../../infra/errors.js';
import { hasActorPermission, type AuthenticatedContext } from '../../infra/tenant-context.js';
import { isCostHiddenForActorTx } from '../pdf/pdf-access.helper.js';

export async function lockReceiptTx(tx: TezAccountTx, receiptId: string, orderId: string, supplierId: string) {
  const [receipt] = await tx.select().from(fulfillmentNotes).where(and(
    eq(fulfillmentNotes.id, receiptId), eq(fulfillmentNotes.docType, 'GRN'), eq(fulfillmentNotes.sourceOrderId, orderId),
    eq(fulfillmentNotes.partyType, 'supplier'), eq(fulfillmentNotes.partyId, supplierId)
  )).for('update');

  if (!receipt) {
    throw new NotFoundError('Goods Receipt Note not found for this Purchase Order');
  }

  return receipt;
}

export async function receiptLinesTx(tx: TezAccountTx, receiptIds: string[], lockStock = false) {
  const query = tx.select({
    line: goodsReceiptLines, lot: stockLots, layer: inventoryCostLayers,
  }).from(goodsReceiptLines)
    .innerJoin(stockLots, eq(stockLots.id, goodsReceiptLines.lotId))
    .innerJoin(inventoryCostLayers, and(eq(inventoryCostLayers.lotId, stockLots.id),
      eq(inventoryCostLayers.sourceType, 'GRN'), eq(inventoryCostLayers.sourceId, goodsReceiptLines.receiptId)))
    .where(inArray(goodsReceiptLines.receiptId, receiptIds)).orderBy(asc(inventoryCostLayers.id));
  const rows = await (lockStock ? query.for('update') : query);
  const allocations = await tx.select({
    allocation: purchaseBillAllocations, billNumber: supplierBills.billNumber,
    status: supplierBills.status, voidDate: journalEntries.entryDate,
  }).from(purchaseBillAllocations)
    .innerJoin(supplierBills, eq(supplierBills.id, purchaseBillAllocations.billId))
    .leftJoin(journalEntries, eq(journalEntries.id, supplierBills.voidedByJournalId))
    .where(inArray(purchaseBillAllocations.receiptLineId, rows.map(r => r.line.id)));
  const byLine = new Map<string, typeof allocations>();

  for (const a of allocations) {
    const id = a.allocation.receiptLineId;

    if (id) {
      const items = byLine.get(id) ?? [];

      items.push(a);
      byLine.set(id, items);
    }
  }

  return rows.map(({ line, lot, layer }) => {
    const bills = byLine.get(line.id) ?? [];
    const active = bills.filter(b => b.status !== 'voided');
    const qtyBilled = Number(active.reduce((sum, b) => sum + Number(b.allocation.qtyBase), 0).toFixed(4));
    const qtyOpen = Number((Number(line.qtyBase) - qtyBilled).toFixed(4));
    const openMinor = line.amountMinor - active.reduce((sum, b) => sum + (b.allocation.amountMinor ?? 0n), 0n);
    const openTxnMinor = line.amountTxnMinor - active.reduce((sum, b) => sum + (b.allocation.amountTxnMinor ?? 0n), 0n);
    const stockIntact = layer.qtyRemainingBase === line.qtyBase && lot.qtyRemainingBase === line.qtyBase
      && layer.remainingCostMinor === line.amountMinor && layer.landedCostPerUnitMinor === 0n;

    return { line, lot, layer, bills, qtyBilled, qtyOpen, openMinor, openTxnMinor, stockIntact };
  });
}

export function receiptFacts(rows: Awaited<ReturnType<typeof receiptLinesTx>>) {
  return {
    hasUnbilled: rows.some(r => r.qtyOpen > 0),
    hasBills: rows.some(r => r.qtyBilled > 0),
    stockIntact: rows.length > 0 && rows.every(r => r.stockIntact),
  };
}

export async function getGoodsReceipts(db: TezAccountDb, actor: AuthenticatedContext, orderId: string) {
  const { organizationId, actorId, actorRole, permissions, hideCostAndMargin } = actor;
  const showBills = hasActorPermission(actor, 'supplier_bills', 'view');

  return withTenantTx(db, organizationId, async tx => {
    const hidden = await isCostHiddenForActorTx(tx, organizationId, actorId, actorRole, permissions, hideCostAndMargin);
    const notes = await tx.select().from(fulfillmentNotes).where(and(
      eq(fulfillmentNotes.organizationId, organizationId), eq(fulfillmentNotes.docType, 'GRN'),
      eq(fulfillmentNotes.sourceOrderId, orderId), eq(fulfillmentNotes.partyType, 'supplier')
    )).orderBy(desc(fulfillmentNotes.docDate), desc(fulfillmentNotes.docNumber));
    const rows = notes.length ? await receiptLinesTx(tx, notes.map(n => n.id)) : [];

    return notes.map(note => {
      const items = rows.filter(r => r.line.receiptId === note.id);
      const allowed = getAllowedEvents(goodsReceiptMachine, note.status as GoodsReceiptStatus, receiptFacts(items));

      return {
        id: note.id, number: note.docNumber, date: note.docDate, notes: note.notes, status: note.status, allowed,
        lines: items.map(r => ({
          id: r.line.id, orderLineId: r.line.orderLineId, lotCode: r.lot.lotCode, serialNumber: r.lot.serialNumber,
          openTxnMinor: hidden ? undefined : r.openTxnMinor.toString(),
          qty: Number(r.line.qtyBase), qtyBilled: r.qtyBilled, qtyOpen: r.qtyOpen,
          bills: showBills ? r.bills.map(b => ({ number: b.billNumber, status: b.status, qty: Number(b.allocation.qtyBase) })) : [],
        })),
      };
    });
  }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
}
