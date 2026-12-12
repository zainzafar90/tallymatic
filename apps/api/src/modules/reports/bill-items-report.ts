import type { TezAccountTx } from '@tezaccount/db';
import { minorToNumber } from '@tezaccount/shared';
import { groupRows, reportTable, sumMinor } from './report-table.js';
import { reportProductFilterTx } from './report-product-filter.js';
import { reportItemsTx } from './report-items.query.js';
import type { ReportRunRequest } from './report-types.js';

interface Bill {
  id: string;
  number: string;
  date: string;
  docType: string;
  party: string;
  totalMinor: bigint;
  taxMinor: bigint;
}

export async function billItemsReport(tx: TezAccountTx, req: ReportRunRequest, variant: string, bills: Bill[], baseDigits: number) {
  const products = variant.startsWith('bills_products_');
  const items = await reportItemsTx(tx, req.organizationId, false, bills.map(b => b.id), await reportProductFilterTx(tx, req));
  const lines = bills.flatMap(bill => {
    const sign = bill.docType === 'VC' ? -1n : 1n;
    const details = items.get(bill.id) ?? [null];

    return details.map((item, i) => ({
      bill, item, amount: item ? item.amount * sign : null,
      qty: item?.qty != null ? item.qty * sign : null,
      total: i === 0 ? bill.totalMinor * sign : null,
      tax: i === 0 ? bill.taxMinor * sign : null,
    }));
  }).filter(l => !products || l.item?.productId);
  const itemCols = [
    { key: 'code', label: 'Code' }, { key: 'product', label: products ? 'Product' : 'Description' },
    { key: 'qty', label: 'Qty', type: 'number' }, { key: 'amount', label: 'Line Amount', type: 'number' },
  ] as const;
  const total = sumMinor(lines, l => (products ? l.amount : l.total) ?? 0n, baseDigits);
  const totals = { count: new Set(lines.map(l => l.bill.id)).size, total };

  if (variant === 'bills_products_summary') {
    const rows = groupRows(lines, l => l.item?.productId ?? '').map(g => ({
      code: g[0].item?.code ?? '', product: g[0].item?.product ?? '',
      qty: g.some(l => l.qty === null) ? null : sumMinor(g, l => l.qty ?? 0n, 4),
      amount: sumMinor(g, l => l.amount ?? 0n, baseDigits),
      count: new Set(g.map(l => l.bill.id)).size,
    }));

    return reportTable(req, [...itemCols, { key: 'count', label: 'Documents', type: 'number' }], rows, totals);
  }

  if (variant === 'bills_products_detail') {
    lines.sort((a, b) => (a.item?.code ?? '').localeCompare(b.item?.code ?? ''));
  }

  const rows = lines.map(({ bill, item, amount, qty, total, tax }) => ({
    date: bill.date, number: bill.number, docType: bill.docType, supplier: bill.party,
    code: item?.code ?? '', product: item?.product ?? '', qty: qty === null ? null : minorToNumber(qty, 4),
    amount: amount === null ? null : minorToNumber(amount, baseDigits),
    ...products ? {} : { tax: tax === null ? null : minorToNumber(tax, baseDigits), total: total === null ? null : minorToNumber(total, baseDigits) },
  }));

  return reportTable(req, [
    { key: 'date', label: 'Date' }, { key: 'docType', label: 'Type' }, { key: 'number', label: 'Bill #' },
    { key: 'supplier', label: 'Supplier' }, ...itemCols,
    ...products ? [] : [{ key: 'tax', label: 'Tax', type: 'number' as const }, { key: 'total', label: 'Total', type: 'number' as const }],
  ], rows, totals);
}
