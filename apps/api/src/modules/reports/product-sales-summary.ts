import type { TezAccountTx } from '@tezaccount/db';
import { groupRows, reportTable, sumMinor } from './report-table.js';
import type { ReportExecutionResult, ReportRunRequest } from './report-types.js';
import { salesByBatchTx, type SignedSale } from './sales-batches.query.js';

function history(group: SignedSale[]) {
  const sales = group.filter(line => line.docType === 'SI');
  const dates = sales.map(line => line.date).sort();

  return {
    customer: group[0]?.customer ?? '', firstSale: dates[0] ?? null, lastSale: dates.at(-1) ?? null,
    invoiceCount: new Set(sales.map(line => line.invoiceId)).size,
  };
}

export async function productSalesSummary(
  tx: TezAccountTx, req: ReportRunRequest, variant: string, lines: SignedSale[], baseDigits: number
): Promise<ReportExecutionResult> {
  const byCategory = variant === 'sales_categories';
  const byCustomer = variant === 'sales_customer_history';
  const byBatch = variant === 'sales_batches';
  const entries = byBatch ? await salesByBatchTx(tx, req.organizationId, lines) : lines;
  const groups = groupRows(entries, line => {
    if (byCategory) {
      return line.categoryId ?? '';
    }

    return [line.productId, byCustomer ? line.customerId : '', line.lotId].join('/');
  });

  const columns: ReportExecutionResult['columns'] = [];

  if (byCustomer) {
    columns.push({ key: 'customer', label: 'Customer' });
  }

  if (byCategory) {
    columns.push({ key: 'category', label: 'Category' });
  } else {
    columns.push({ key: 'code', label: 'Code' }, { key: 'product', label: 'Product' });
  }

  if (byBatch) {
    columns.push({ key: 'lot', label: 'Batch / Lot' });
  }

  if (byCustomer) {
    columns.push({ key: 'firstSale', label: 'First Sale' }, { key: 'lastSale', label: 'Last Sale' },
      { key: 'invoiceCount', label: 'Invoices', type: 'number' });
  }

  groups.sort(([a], [b]) => {
    if (byCategory) {
      return (a.category ?? '').localeCompare(b.category ?? '');
    }

    const party = byCustomer ? a.customer.localeCompare(b.customer) : 0;

    return party || a.code.localeCompare(b.code) || (a.lot ?? '').localeCompare(b.lot ?? '');
  });

  const rows = groups.map(group => {
    const first = group[0];
    const identity: Record<string, string> = byCategory
      ? { category: first.category ?? 'Uncategorized', ...!first.categoryId ? { categoryValueCode: 'uncategorized' } : {} }
      : { code: first.code, product: first.product };

    return {
      ...identity,
      ...byCustomer ? history(group) : {},
      ...byBatch ? { lot: first.lot ?? 'No confirmed batch', ...!first.lotId ? { lotValueCode: 'unassigned_lot' } : {} } : {},
      soldQty: sumMinor(group, line => line.docType === 'SI' ? line.qty : 0n, 4),
      returnedQty: sumMinor(group, line => line.docType === 'SC' ? -line.qty : 0n, 4),
      qty: sumMinor(group, line => line.qty, 4), discount: sumMinor(group, line => line.discount, baseDigits),
      tax: sumMinor(group, line => line.tax, baseDigits), total: sumMinor(group, line => line.total, baseDigits),
    };
  });

  return reportTable(req, [
    ...columns, { key: 'soldQty', label: 'Sold Qty', type: 'number' }, { key: 'returnedQty', label: 'Returned Qty', type: 'number' },
    { key: 'qty', label: 'Net Qty', type: 'number' }, { key: 'discount', label: 'Discount', type: 'number' },
    { key: 'tax', label: 'Tax', type: 'number' }, { key: 'total', label: 'Total', type: 'number' },
  ], rows, { count: rows.length, units: sumMinor(lines, line => line.qty, 4), total: sumMinor(lines, line => line.total, baseDigits) });
}
