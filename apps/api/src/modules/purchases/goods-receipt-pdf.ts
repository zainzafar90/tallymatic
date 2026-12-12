import { and, asc, eq } from 'drizzle-orm';
import {
  fulfillmentNotes, goodsReceiptLines, products, purchaseOrders, stockLots, suppliers,
  warehouses, withTenantTx, type TezAccountDb,
} from '@tezaccount/db';
import { formatDisplayDate } from '@tezaccount/shared';
import { NotFoundError } from '../../infra/errors.js';
import { A4_CONTENT_W, A4_MARGIN, renderPdfBuffer } from '../pdf/pdf-core.helper.js';
import { drawA4Letterhead, drawPartyAndMetaBox, drawTotalsAndSignatures, drawVectorTable, formatVoucherStatus } from '../pdf/pdf-layout.helper.js';
import { loadOrgLetterheadTx } from '../pdf/pdf-letterhead.query.js';

export async function goodsReceiptPdf(db: TezAccountDb, organizationId: string, receiptId: string) {
  const { org, note, lines } = await withTenantTx(db, organizationId, async tx => {
    const org = await loadOrgLetterheadTx(tx, organizationId);
    const [note] = await tx.select({
      number: fulfillmentNotes.docNumber, date: fulfillmentNotes.docDate, status: fulfillmentNotes.status,
      poNumber: purchaseOrders.poNumber, warehouse: warehouses.name, supplier: suppliers.businessName,
    }).from(fulfillmentNotes)
      .innerJoin(purchaseOrders, eq(purchaseOrders.id, fulfillmentNotes.sourceOrderId))
      .innerJoin(suppliers, eq(suppliers.id, fulfillmentNotes.partyId))
      .innerJoin(warehouses, eq(warehouses.id, fulfillmentNotes.warehouseId))
      .where(and(eq(fulfillmentNotes.id, receiptId), eq(fulfillmentNotes.docType, 'GRN'), eq(fulfillmentNotes.partyType, 'supplier')));

    if (!note) {
      throw new NotFoundError('Goods Receipt Note not found');
    }

    const lines = await tx.select({
      product: products.name, code: products.code, lot: stockLots.lotCode, serial: stockLots.serialNumber,
      expiry: stockLots.shelfExpiryDate, warranty: stockLots.supplierWarrantyUntil, qty: goodsReceiptLines.qtyBase,
    }).from(goodsReceiptLines)
      .innerJoin(stockLots, eq(stockLots.id, goodsReceiptLines.lotId))
      .innerJoin(products, eq(products.id, stockLots.productId))
      .where(eq(goodsReceiptLines.receiptId, receiptId)).orderBy(asc(products.code), asc(stockLots.lotCode), asc(goodsReceiptLines.id));

    return { org, note, lines };
  }, { isolationLevel: 'repeatable read', accessMode: 'read only' });

  const format = (date: string | null) => date ? formatDisplayDate(date, org.dateFormat) : '-';
  const bytes = await renderPdfBuffer({ size: 'A4', margin: A4_MARGIN }, doc => {
    let y = drawA4Letterhead(doc, org, 'GOODS RECEIPT NOTE', note.number, formatVoucherStatus(note.status));

    y = drawPartyAndMetaBox(doc, y, 'Supplier', [note.supplier], [
      ['Receipt date', format(note.date)], ['Purchase Order', note.poNumber], ['Warehouse', note.warehouse],
    ]);
    y = drawVectorTable(doc, y, [
      { label: 'Product', width: 145 }, { label: 'Stock Lot / Serial', width: A4_CONTENT_W - 360 },
      { label: 'Shelf expiry', width: 78 }, { label: 'Warranty until', width: 78 }, { label: 'Qty', width: 59, align: 'right' },
    ], lines.map(l => [
      `${l.code} · ${l.product}`, [l.lot, l.serial].filter(Boolean).join(' / '), format(l.expiry), format(l.warranty), String(Number(l.qty)),
    ]));
    const total = Number(lines.reduce((sum, line) => sum + Number(line.qty), 0).toFixed(4));

    drawTotalsAndSignatures(doc, y, [{ label: 'Received quantity', value: String(total), bold: true, accent: true }], ['Delivered by', 'Received by']);
  });

  return { bytes, number: note.number };
}
