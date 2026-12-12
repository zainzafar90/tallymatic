import { reportProductFilterTx } from './report-product-filter.js';
import { matchesSelection } from './report-selection.js';
import { masterFieldFilter } from './master-field-filter.js';
import { and, eq, isNotNull, lte, sql } from 'drizzle-orm';
import {
  products, salesInvoiceLines as lines, salesInvoices as invoices,
  stockLots as lots, warehouses, type TezAccountTx,
} from '@tezaccount/db';
import { reconstructHistoricalLayersTx } from './historical-stock.helper.js';
import { groupRows, reportPeriod, reportTable } from './report-table.js';
import type { ReportRunRequest } from './report-types.js';
import { stockMovementsTx } from './stock-movements.query.js';

const location = [
  { key: 'sku', label: 'SKU' }, { key: 'product', label: 'Product' }, { key: 'warehouse', label: 'Warehouse' },
];
const identity = [{ key: 'serial', label: 'Serial Number' }, { key: 'lot', label: 'Batch / Lot' }];
const qty = { key: 'qty', label: 'Qty', type: 'number' as const };
const date = { key: 'date', label: 'Date' };

function sumQty(rows: { qty: number }[]) {
  return rows.reduce((sum, r) => sum + Math.round(r.qty * 10000), 0) / 10000;
}

async function serialSalesTx(tx: TezAccountTx, req: ReportRunRequest, asOfDate: string) {
  const sales = await tx.select({
    date: invoices.invoiceDate, document: invoices.invoiceNumber, status: invoices.status,
    sku: products.code, product: products.name, warehouse: warehouses.name, serial: lines.serialNumber,
    lot: lots.lotCode, qty: lines.qtyBase,
  }).from(lines)
    .innerJoin(invoices, and(eq(invoices.organizationId, req.organizationId), eq(invoices.id, lines.invoiceId)))
    .innerJoin(products, and(eq(products.organizationId, req.organizationId), eq(products.id, lines.productId)))
    .leftJoin(warehouses, and(eq(warehouses.organizationId, req.organizationId), eq(warehouses.id, lines.warehouseId)))
    .leftJoin(lots, and(eq(lots.organizationId, req.organizationId), eq(lots.id, lines.lotId)))
    .where(and(
      eq(lines.organizationId, req.organizationId), eq(invoices.docType, 'SI'), isNotNull(lines.serialNumber),
      masterFieldFilter(products.customFields, req), reportPeriod(invoices.invoiceDate, req), lte(invoices.invoiceDate, asOfDate),
      req.serialNumber ? sql`lower(btrim(${lines.serialNumber})) = lower(btrim(${req.serialNumber}))` : undefined,
      await reportProductFilterTx(tx, req),
      req.warehouseId ? eq(lines.warehouseId, req.warehouseId) : undefined
    )).orderBy(invoices.invoiceDate, invoices.invoiceNumber, lines.id);
  const rows = sales.map(row => ({ ...row, qty: Number(row.qty) }));

  return reportTable(req, [
    date, { key: 'document', label: 'Invoice No' }, ...location, ...identity, qty, { key: 'status', label: 'Status' },
  ], rows, { units: sumQty(rows.filter(r => r.status !== 'voided')) });
}

async function stockSnapshotTx(tx: TezAccountTx, req: ReportRunRequest, variant: string, asOfDate: string) {
  const org = req.organizationId;
  const productFilter = await reportProductFilterTx(tx, req);
  const [layers, items, sites, lotRows] = await Promise.all([
    reconstructHistoricalLayersTx(tx, org, asOfDate, req),
    tx.select({ id: products.id, sku: products.code, name: products.name }).from(products)
      .where(and(eq(products.organizationId, org), masterFieldFilter(products.customFields, req), productFilter)),
    tx.select({ id: warehouses.id, name: warehouses.name }).from(warehouses)
      .where(and(eq(warehouses.organizationId, org), req.warehouseId ? eq(warehouses.id, req.warehouseId) : undefined)),
    tx.select({ id: lots.id, serial: lots.serialNumber, lot: lots.lotCode, received: lots.receivedDate }).from(lots)
      .where(and(eq(lots.organizationId, org), isNotNull(lots.serialNumber),
        req.serialNumber ? sql`lower(btrim(${lots.serialNumber})) = lower(btrim(${req.serialNumber}))` : undefined,
        matchesSelection(lots.productId, req.productId, req.productIds),
        req.warehouseId ? eq(lots.warehouseId, req.warehouseId) : undefined)),
  ]);
  const byProduct = new Map(items.map(p => [p.id, p]));
  const byWarehouse = new Map(sites.map(w => [w.id, w.name]));
  const byLot = new Map(lotRows.map(l => [l.id, l]));
  const stock = layers.flatMap(layer => {
    const product = byProduct.get(layer.productId);
    const warehouse = byWarehouse.get(layer.warehouseId);
    const lot = layer.lotId ? byLot.get(layer.lotId) : undefined;

    if (!product || !warehouse || (!lot && (req.serialNumber || variant === 'serial_stock'))) {
      return [];
    }

    return [{
      sku: product.sku, product: product.name, warehouse, serial: lot?.serial ?? null, lot: lot?.lot ?? null,
      received: lot?.received ?? layer.layerDate, qty: layer.qtyAsOf, key: layer.productId + layer.warehouseId,
    }];
  }).sort((a, b) => a.sku.localeCompare(b.sku) || a.warehouse.localeCompare(b.warehouse) || (a.serial ?? '').localeCompare(b.serial ?? '') || a.key.localeCompare(b.key));

  if (variant === 'serial_stock') {
    const rows = stock.map(({ sku, product, warehouse, serial, lot, received, qty }) => ({ sku, product, warehouse, serial, lot, received, qty }));

    return reportTable(req, [...location, ...identity, { key: 'received', label: 'Received' }, qty], rows, { units: sumQty(rows) });
  }

  const rows = groupRows(stock, row => row.key).map(group => {
    const { sku, product, warehouse } = group[0];
    const row = { sku, product, warehouse, qty: sumQty(group) };

    if (variant === 'stock_quantity') {
      return row;
    }

    const serialized = group.filter(g => g.serial);
    const distinct = new Set(serialized.map(g => g.serial?.trim().toLowerCase())).size;

    return { ...row, serialized: sumQty(serialized), unnumbered: sumQty(group.filter(g => !g.serial)), duplicates: serialized.length - distinct };
  });
  const extra = variant === 'serial_reconciliation' ? [
    { key: 'serialized', label: 'Serialized', type: 'number' as const },
    { key: 'unnumbered', label: 'Unnumbered', type: 'number' as const },
    { key: 'duplicates', label: 'Duplicate Serials', type: 'number' as const },
  ] : [];

  return reportTable(req, [...location, qty, ...extra], rows, { units: sumQty(rows) });
}

export async function runSerialReportTx(tx: TezAccountTx, req: ReportRunRequest, variant: string, asOfDate: string) {
  if (variant === 'serial_sales') {
    return serialSalesTx(tx, req, asOfDate);
  }

  if (variant !== 'serial_trace' && variant !== 'product_activity') {
    return stockSnapshotTx(tx, req, variant, asOfDate);
  }

  const movements = await stockMovementsTx(tx, req, asOfDate);
  const rows = movements.map(({ date, source, document, sku, product, warehouse, serial, lot, qty }) =>
    ({ date, source, document, sku, product, warehouse, serial, lot, qty: Number(qty) }));

  if (variant === 'serial_trace') {
    return reportTable(req, [date, { key: 'source', label: 'Source' }, { key: 'document', label: 'Document' }, ...location, ...identity, qty],
      rows, { movements: rows.length, netQuantity: sumQty(rows) });
  }

  const activity = groupRows(movements, row => row.date + row.product_id + row.warehouse_id).map(group => {
    const { sku, product, warehouse, date } = group[0];
    const units = group.map(m => ({ qty: Number(m.qty) }));

    return { date, sku, product, warehouse, incoming: sumQty(units.filter(u => u.qty > 0)), outgoing: Math.abs(sumQty(units.filter(u => u.qty < 0))), qty: sumQty(units) };
  });

  return reportTable(req, [date, ...location,
    { key: 'incoming', label: 'Qty In', type: 'number' }, { key: 'outgoing', label: 'Qty Out', type: 'number' },
    { key: 'qty', label: 'Net Qty', type: 'number' },
  ], activity, { netQuantity: sumQty(activity) });
}
