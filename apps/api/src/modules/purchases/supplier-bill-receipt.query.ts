import { and, asc, eq, isNotNull, sql } from 'drizzle-orm';
import {
  fulfillmentNotes, goodsReceiptLines, products, purchaseBillAllocations, stockLots, supplierBills,
  suppliers, warehouses, type TezAccountTx,
} from '@tezaccount/db';
import { NotFoundError, StateConflictError } from '../../infra/errors.js';

type Bill = Pick<typeof supplierBills.$inferSelect, 'id' | 'docType' | 'origin' | 'status'>;

function eligible(bill: Bill) {
  return bill.docType === 'VI' && bill.origin === 'transaction' && ['approved', 'partially_paid', 'paid'].includes(bill.status);
}

function receivedLots(tx: TezAccountTx, ids: string[]) {
  const included = sql`any(${sql.param(ids)}::uuid[])`;
  const direct = tx.select({
    billId: stockLots.sourceDocId, lotId: stockLots.id, qty: stockLots.qtyReceivedBase,
    receiptId: sql<string | null>`NULL::uuid`.as('receipt_id'),
  }).from(stockLots).where(and(eq(stockLots.sourceDocType, 'VI'), eq(stockLots.sourceDocId, included)));
  const allocated = tx.select({
    billId: purchaseBillAllocations.billId, lotId: goodsReceiptLines.lotId, qty: purchaseBillAllocations.qtyBase,
    receiptId: goodsReceiptLines.receiptId,
  }).from(purchaseBillAllocations)
    .innerJoin(goodsReceiptLines, eq(goodsReceiptLines.id, purchaseBillAllocations.receiptLineId))
    .where(eq(purchaseBillAllocations.billId, included));

  return direct.unionAll(allocated).as('received');
}

export async function printableBillReceiptIdsTx(tx: TezAccountTx, bills: Bill[]) {
  const ids = bills.filter(eligible).map(bill => bill.id);

  if (!ids.length) {
    return new Set<string>();
  }

  const lots = receivedLots(tx, ids);
  const rows = await tx.selectDistinct({ id: lots.billId }).from(lots).where(isNotNull(lots.billId));

  return new Set(rows.map(row => row.id));
}

export async function supplierBillReceiptTx(tx: TezAccountTx, billId: string) {
  const [bill] = await tx.select({
    id: supplierBills.id, number: supplierBills.billNumber, date: supplierBills.billDate, status: supplierBills.status,
    docType: supplierBills.docType, origin: supplierBills.origin, supplier: suppliers.businessName,
  }).from(supplierBills).innerJoin(suppliers, eq(suppliers.id, supplierBills.supplierId)).where(eq(supplierBills.id, billId));

  if (!bill || !eligible(bill)) {
    throw new NotFoundError('Supplier Bill Goods Receipt Note not found');
  }

  const lots = receivedLots(tx, [billId]);
  const lines = await tx.select({
    product: products.name, code: products.code, lot: stockLots.lotCode, serial: stockLots.serialNumber,
    expiry: stockLots.shelfExpiryDate, warranty: stockLots.supplierWarrantyUntil, qty: lots.qty,
    warehouse: warehouses.name, receiptNumber: fulfillmentNotes.docNumber, receivedDate: stockLots.receivedDate,
    warehouseId: stockLots.warehouseId, receiptId: lots.receiptId, receiptDate: fulfillmentNotes.docDate,
  }).from(lots)
    .innerJoin(stockLots, eq(stockLots.id, lots.lotId))
    .innerJoin(products, eq(products.id, stockLots.productId))
    .innerJoin(warehouses, eq(warehouses.id, stockLots.warehouseId))
    .leftJoin(fulfillmentNotes, and(eq(stockLots.sourceDocType, 'GRN'), eq(fulfillmentNotes.id, stockLots.sourceDocId),
      eq(fulfillmentNotes.id, lots.receiptId), eq(fulfillmentNotes.warehouseId, stockLots.warehouseId),
      eq(fulfillmentNotes.docType, 'GRN'), eq(fulfillmentNotes.partyType, 'supplier')))
    .orderBy(asc(products.code), asc(stockLots.lotCode), asc(stockLots.id));
  const [first] = lines;

  if (!first) {
    throw new NotFoundError('Supplier Bill Goods Receipt Note not found');
  }

  if (lines.some(line => line.receiptId !== first.receiptId || line.warehouseId !== first.warehouseId
    || line.receivedDate !== (line.receiptId ? line.receiptDate : bill.date))) {
    throw new StateConflictError('Supplier Bill stock has inconsistent receipt, Warehouse or date information', 'INCONSISTENT_BILL_RECEIPT');
  }

  return { bill, lines, warehouse: first.warehouse, receiptNumber: first.receiptNumber, receivedDate: first.receivedDate };
}
