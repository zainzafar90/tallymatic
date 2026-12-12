import { and, asc, eq } from 'drizzle-orm';
import {
  fulfillmentNotes, goodsReceiptLines, products, purchaseOrders, stockLots, suppliers,
  warehouses, withTenantTx, type TezAccountDb,
} from '@tezaccount/db';
import { formatDisplayDate, minorToDecimalString, toMinor } from '@tezaccount/shared';
import { NotFoundError } from '../../infra/errors.js';
import { A4_CONTENT_W, A4_MARGIN, renderPdfBuffer, type OrgLetterhead } from '../pdf/pdf-core.helper.js';
import { drawA4Letterhead, drawPartyAndMetaBox, drawTotalsAndSignatures, drawVectorTable, formatVoucherStatus } from '../pdf/pdf-layout.helper.js';
import { loadOrgLetterheadTx } from '../pdf/pdf-letterhead.query.js';
import { supplierBillReceiptTx } from './supplier-bill-receipt.query.js';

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

  const bytes = await renderReceipt(org, lines, {
    number: note.number, supplier: note.supplier, subtitle: formatVoucherStatus(note.status), totalLabel: 'Received quantity',
    meta: [['Receipt date', formatDisplayDate(note.date, org.dateFormat)], ['Purchase Order', note.poNumber], ['Warehouse', note.warehouse]],
  });

  return { bytes, number: note.number };
}

export async function supplierBillReceiptPdf(db: TezAccountDb, organizationId: string, billId: string) {
  const { org, bill, lines, warehouse, receiptNumber, receivedDate } = await withTenantTx(db, organizationId, async tx => ({
    org: await loadOrgLetterheadTx(tx, organizationId),
    ...await supplierBillReceiptTx(tx, billId),
  }), { isolationLevel: 'repeatable read', accessMode: 'read only' });
  const meta: Array<[string, string]> = [
    ['Supplier Bill', bill.number], ['Bill date', formatDisplayDate(bill.date, org.dateFormat)],
    ['Receipt date', formatDisplayDate(receivedDate, org.dateFormat)], ['Warehouse', warehouse],
  ];

  if (receiptNumber) {
    meta.push(['Source receipt', receiptNumber]);
  }

  const bytes = await renderReceipt(org, lines, {
    number: bill.number, supplier: bill.supplier, subtitle: 'Supplier Bill · GRNVI', totalLabel: 'Billed qty (base units)', meta,
  });

  return { bytes, number: 'GRNVI-' + bill.number };
}

interface ReceiptLine {
  product: string;
  code: string;
  lot: string;
  serial: string | null;
  expiry: string | null;
  warranty: string | null;
  qty: string;
}

function renderReceipt(org: OrgLetterhead, lines: ReceiptLine[], note: {
  number: string; supplier: string; subtitle: string; totalLabel: string; meta: Array<[string, string]>;
}) {
  const format = (date: string | null) => date ? formatDisplayDate(date, org.dateFormat) : '-';
  const quantity = (value: bigint) => minorToDecimalString(value, 4).replace(/\.?0+$/, '');

  return renderPdfBuffer({ size: 'A4', margin: A4_MARGIN }, doc => {
    let y = drawA4Letterhead(doc, org, 'GOODS RECEIPT NOTE', note.number, note.subtitle);

    y = drawPartyAndMetaBox(doc, y, 'Supplier', [note.supplier], note.meta);
    y = drawVectorTable(doc, y, [
      { label: 'Product', width: 145 }, { label: 'Stock Lot / Serial', width: A4_CONTENT_W - 360 },
      { label: 'Shelf expiry', width: 78 }, { label: 'Warranty until', width: 78 }, { label: 'Qty', width: 59, align: 'right' },
    ], lines.map(l => [
      `${l.code} · ${l.product}`, [l.lot, l.serial].filter(Boolean).join(' / '), format(l.expiry), format(l.warranty), quantity(toMinor(l.qty, 4)),
    ]));
    const total = lines.reduce((sum, line) => sum + toMinor(line.qty, 4), 0n);

    drawTotalsAndSignatures(doc, y, [{ label: note.totalLabel, value: quantity(total), bold: true, accent: true }], ['Delivered by', 'Received by']);
  });
}
