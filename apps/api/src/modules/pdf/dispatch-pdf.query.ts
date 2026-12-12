import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { customers, fulfillmentNotes, products, salesOrders, stockLots, warehouses, type TezAccountTx } from '@tezaccount/db';
import { formatDisplayDate, toMinor } from '@tezaccount/shared';
import { NotFoundError, StateConflictError } from '../../infra/errors.js';
import type { AuthenticatedContext } from '../../infra/tenant-context.js';
import type { PrintDocument } from './document-pdf.renderer.js';
import { quantityText } from './order-pdf.query.js';
import { A4_CONTENT_W, type OrgLetterhead } from './pdf-core.helper.js';

const dispatchLines = z.array(z.object({
  productId: z.string().uuid(),
  qty: z.number().positive(),
  splits: z.array(z.object({ lotId: z.string().uuid().nullish(), qtyConsumed: z.number().positive() })),
})).min(1);

export async function dispatchPrintTx(
  tx: TezAccountTx, { organizationId }: AuthenticatedContext, id: string, org: OrgLetterhead
): Promise<PrintDocument> {
  const [row] = await tx.select({
    note: fulfillmentNotes, order: salesOrders.docNumber, name: customers.businessName,
    address: customers.shippingAddress, warehouse: warehouses.name,
  }).from(fulfillmentNotes)
    .innerJoin(salesOrders, and(
      eq(salesOrders.organizationId, organizationId), eq(salesOrders.id, fulfillmentNotes.sourceOrderId),
      eq(salesOrders.docType, 'SO'), eq(salesOrders.customerId, fulfillmentNotes.partyId)
    ))
    .innerJoin(customers, and(eq(customers.organizationId, organizationId), eq(customers.id, fulfillmentNotes.partyId)))
    .leftJoin(warehouses, and(eq(warehouses.organizationId, organizationId), eq(warehouses.id, fulfillmentNotes.warehouseId)))
    .where(and(
      eq(fulfillmentNotes.organizationId, organizationId), eq(fulfillmentNotes.id, id),
      eq(fulfillmentNotes.docType, 'GDN'), eq(fulfillmentNotes.partyType, 'customer')
    ));

  if (!row) {
    throw new NotFoundError('Goods Dispatch Note not found');
  }

  const { note } = row;
  const parsed = dispatchLines.safeParse(note.linesJson);

  if (!parsed.success) {
    throw new StateConflictError('Missing dispatch lines');
  }

  const lines = parsed.data;
  const items = await tx.select({ id: products.id, code: products.code, name: products.name }).from(products)
    .where(and(eq(products.organizationId, organizationId), inArray(products.id, lines.map(l => l.productId))));
  const lotIds = lines.flatMap(l => l.splits.flatMap(s => s.lotId ? [s.lotId] : []));
  const lots = lotIds.length ? await tx.select({
    id: stockLots.id, productId: stockLots.productId, code: stockLots.lotCode, serial: stockLots.serialNumber, expiry: stockLots.shelfExpiryDate,
  }).from(stockLots).where(and(eq(stockLots.organizationId, organizationId), inArray(stockLots.id, lotIds))) : [];
  const byProduct = new Map(items.map(item => [item.id, item]));
  const byLot = new Map(lots.map(lot => [lot.id, lot]));
  const date = (value: string) => formatDisplayDate(value, org.dateFormat);
  const rows: string[][] = [];
  let total = 0n;

  for (const line of lines) {
    const item = byProduct.get(line.productId);
    const splits = line.splits.length ? line.splits : [{ lotId: null, qtyConsumed: line.qty }];
    const qty = splits.reduce((sum, split) => sum + toMinor(split.qtyConsumed, 4), 0n);

    if (!item || qty !== toMinor(line.qty, 4)) {
      throw new StateConflictError('Dispatch quantities do not match');
    }

    total += qty;

    for (const split of splits) {
      const lot = split.lotId ? byLot.get(split.lotId) : null;

      if (split.lotId && lot?.productId !== line.productId) {
        throw new StateConflictError('Stock Lot does not match the dispatched Product');
      }

      rows.push([
        item.code + '   ' + item.name, [lot?.code, lot?.serial].filter(Boolean).join(' / ') || '-',
        lot?.expiry ? date(lot.expiry) : '-', quantityText(toMinor(split.qtyConsumed, 4)),
      ]);
    }
  }

  return {
    title: 'GOODS DISPATCH NOTE', number: note.docNumber, date: note.docDate, status: note.dispatchVoidedOn ? 'cancelled' : note.status,
    subject: 'Customer   /   ' + row.name,
    details: [
      row.address, 'Sales Order   ' + row.order, row.warehouse && 'Warehouse   ' + row.warehouse,
      note.dispatchVoidedOn && 'Voided on   ' + date(note.dispatchVoidedOn),
    ],
    notes: note.notes,
    columns: [
      { label: 'Product', width: A4_CONTENT_W - 290 }, { label: 'Stock Lot / Serial', width: 150 },
      { label: 'Shelf expiry', width: 80 }, { label: 'Qty', width: 60, align: 'right' },
    ],
    rows, totals: [['Quantity', quantityText(total)]], signatures: ['Dispatched by', 'Received by'],
  };
}
