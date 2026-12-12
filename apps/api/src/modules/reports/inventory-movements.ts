import type { TezAccountTx } from '@tezaccount/db';
import { toMinor } from '@tezaccount/shared';
import { groupRows, reportTable } from './report-table.js';
import type { ReportRunRequest } from './report-types.js';
import { stockMovementsTx } from './stock-movements.query.js';

type Movements = Awaited<ReturnType<typeof stockMovementsTx>>;
const productColumns = [
  { key: 'sku', label: 'SKU' }, { key: 'product', label: 'Product' }, { key: 'warehouse', label: 'Warehouse' },
];
const sourceColumn = { key: 'source', label: 'Source' };
const qtyColumns = [
  { key: 'incoming', label: 'Qty In', type: 'number' as const },
  { key: 'outgoing', label: 'Qty Out', type: 'number' as const },
  { key: 'qty', label: 'Net Qty', type: 'number' as const },
];

function quantity(rows: Movements, include: (source: string, qty: number) => boolean = () => true) {
  let scaled = 0n;

  for (const row of rows) {
    if (include(row.source, Number(row.qty))) {
      scaled += toMinor(row.qty, 4);
    }
  }

  return Number(scaled) / 10000;
}

function directions(rows: Movements) {
  return {
    incoming: quantity(rows, (_, qty) => qty > 0), outgoing: Math.abs(quantity(rows, (_, qty) => qty < 0)), qty: quantity(rows),
  };
}

function matches(variant: string, source: string) {
  if (variant === 'opening_stock') {
    return source === 'OS';
  }

  if (variant === 'adjustment_detail') {
    return ['ADI', 'ADO'].includes(source);
  }

  if (variant === 'transfer_detail' || variant === 'transfer_summary') {
    return source === 'TRF';
  }

  return true;
}

function stockStatement(req: ReportRunRequest, movements: Movements, finished: boolean) {
  const rows = groupRows(movements, m => m.product_id + m.warehouse_id).map(group => {
    const { sku, product, warehouse } = group[0];
    const prior = group.filter(m => req.fromDate && m.date < req.fromDate);
    const period = group.filter(m => !req.fromDate || m.date >= req.fromDate);
    const common = { sku, product, warehouse, opening: quantity(prior), closing: quantity(group) };

    if (finished) {
      return {
        ...common, produced: quantity(period, (type, amount) => type === 'ASM' && amount > 0),
        received: quantity(period, (type, amount) => type !== 'ASM' && amount > 0),
        issued: Math.abs(quantity(period, (_, amount) => amount < 0)),
      };
    }

    const purchase = ['VI', 'GRN', 'VC'];
    const sale = ['SI', 'GDN', 'SC'];

    return {
      ...common,
      purchased: quantity(period, source => purchase.includes(source.replace(/^REV /, ''))),
      sold: -quantity(period, source => sale.includes(source.replace(/^REV /, ''))),
      other: quantity(period, source => ![...sale, ...purchase].includes(source.replace(/^REV /, ''))),
    };
  });

  const details = finished ? [
    { key: 'produced', label: 'Produced Qty' }, { key: 'received', label: 'Other Receipts' }, { key: 'issued', label: 'Qty Out' },
  ] : [
    { key: 'purchased', label: 'Purchased Qty' }, { key: 'sold', label: 'Sold Qty' }, { key: 'other', label: 'Other Movement' },
  ];

  return reportTable(req, [...productColumns,
    { key: 'opening', label: 'Opening Qty', type: 'number' },
    ...details.map(c => ({ ...c, type: 'number' as const })),
    { key: 'closing', label: 'Closing Qty', type: 'number' },
  ], rows, { units: quantity(movements) });
}

export async function inventoryMovementsTx(tx: TezAccountTx, req: ReportRunRequest, variant: string, asOfDate: string) {
  const finished = variant === 'finished_stock';
  const closing = finished || variant === 'stock_sales_purchases';
  const all = await stockMovementsTx(tx, closing ? { ...req, fromDate: undefined } : req, asOfDate, finished);

  if (closing) {
    return stockStatement(req, all, finished);
  }

  const movements = all.filter(m => matches(variant, m.source.replace(/^REV /, '')));
  const totals = { movements: movements.length, netQuantity: quantity(movements) };

  if (variant === 'qty_transaction') {
    const rows = groupRows(movements, m => m.source).map(group => ({
      source: group[0].source, documents: new Set(group.map(m => m.document)).size, ...directions(group),
    }));

    return reportTable(req, [sourceColumn, { key: 'documents', label: 'Transactions', type: 'number' }, ...qtyColumns], rows, totals);
  }

  if (variant === 'transfer_summary' || variant === 'stock_product_totals') {
    const rows = groupRows(movements, m => m.product_id + m.warehouse_id).map(group => {
      const { sku, product, warehouse } = group[0];

      return { sku, product, warehouse, ...directions(group) };
    });

    return reportTable(req, [...productColumns, ...qtyColumns], rows, totals);
  }

  const rows = movements.map(({ date, source, document, sku, product, warehouse, lot, qty }) => ({
    date, source, document, sku, product, warehouse, lot, qty: Number(qty),
  }));

  return reportTable(req, [
    { key: 'date', label: 'Date' }, sourceColumn, { key: 'document', label: 'Document' }, ...productColumns,
    { key: 'lot', label: 'Batch / Lot' }, { key: 'qty', label: 'Qty', type: 'number' },
  ], rows, totals);
}
