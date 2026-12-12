import { reportProductFilterTx } from './report-product-filter.js';
import { and, eq, sql } from 'drizzle-orm';
import { customers, products, salesInvoiceLines as line, salesInvoices as i, type TezAccountTx } from '@tezaccount/db';
import { minorToNumber, toMinor } from '@tezaccount/shared';
import { todayIsoDate } from '../../infra/tenant-context.js';
import { resolveOrgBaseCurrencyTx } from '../fx/fx-context.helper.js';
import { invoiceSellerId } from '../workforce/sales-credit-attribution.js';
import { salesWhere } from './sales-register.query.js';
import { reportTable, sumMinor } from './report-table.js';
import type { ReportExecutionResult, ReportRunRequest } from './report-types.js';

export async function salesPerformance(tx: TezAccountTx, req: ReportRunRequest, variant: string) {
  const org = req.organizationId;
  const { baseDigits } = await resolveOrgBaseCurrencyTx(tx, org);
  const product = variant.startsWith('sales_product_');
  const master = product ? products : customers;
  const byField = variant.endsWith('_field');
  const recency = variant.endsWith('_recency');
  const cutoff = req.toDate ?? todayIsoDate();
  const period = recency ? { ...req, toDate: cutoff } : req;
  const key = byField ? sql<string>`coalesce(${master.customFields}[${req.groupField ?? 1}::int], '')` : master.id;
  const code = product ? products.code : customers.accountNumber;
  const name = product ? products.name : customers.businessName;
  const data = await tx.select({
    key,
    code: sql<string>`min(${code})`, name: sql<string>`min(${name})`,
    first: sql<string | null>`min(${i.invoiceDate}) filter (where ${i.docType} = 'SI')`,
    last: sql<string | null>`max(${i.invoiceDate}) filter (where ${i.docType} = 'SI')`,
    invoices: sql`count(distinct ${i.id}) filter (where ${i.docType} = 'SI')`.mapWith(Number),
    customers: sql`count(distinct ${customers.id})`.mapWith(Number),
    products: sql`count(distinct ${products.id})`.mapWith(Number),
    qty: sql<string>`sum(case when ${i.docType} = 'SC' then -${line.qtyBase} else ${line.qtyBase} end)::text`,
    gross: sql`sum(case when ${i.docType} = 'SI' then ${line.lineTotalMinor} else 0 end)`.mapWith(BigInt),
    credits: sql`sum(case when ${i.docType} = 'SC' then ${line.lineTotalMinor} else 0 end)`.mapWith(BigInt),
  }).from(i)
    .innerJoin(customers, and(eq(customers.organizationId, org), eq(customers.id, i.customerId)))
    .innerJoin(line, and(eq(line.organizationId, org), eq(line.invoiceId, i.id)))
    .innerJoin(products, and(eq(products.organizationId, org), eq(products.id, line.productId)))
    .where(and(
      salesWhere(period, 'transaction', master.customFields),
      await reportProductFilterTx(tx, req),
      req.businessUnitId ? eq(line.businessUnitId, req.businessUnitId) : undefined,
      req.salespersonId ? eq(invoiceSellerId, req.salespersonId) : undefined
    )).groupBy(sql`1`);
  const columns: ReportExecutionResult['columns'] = byField ? [{ key: 'field', label: 'Field Value' }] : [
    { key: 'code', label: product ? 'Code' : 'Account #' }, { key: 'name', label: product ? 'Product' : 'Customer' },
  ];
  const records = data.filter(row => (!recency || row.last !== null) && (!req.excludeZero || row.gross !== row.credits));

  records.sort((a, b) => {
    if (recency && a.last !== b.last) {
      return (a.last ?? '').localeCompare(b.last ?? '');
    }

    return byField ? a.key.localeCompare(b.key) : a.code.localeCompare(b.code);
  });

  return reportTable(req, [
    ...columns, { key: 'first', label: 'First Sale' }, { key: 'last', label: 'Last Sale' },
    ...recency ? [{ key: 'days', label: 'Days Since Sale', type: 'number' }] as const : [],
    { key: 'invoices', label: 'Invoices', type: 'number' }, { key: 'customers', label: 'Distinct Customers', type: 'number' },
    { key: 'products', label: 'Distinct Products', type: 'number' }, { key: 'qty', label: 'Qty', type: 'number' },
    { key: 'gross', label: 'Gross Sales', type: 'number' }, { key: 'credits', label: 'Credits', type: 'number' },
    { key: 'total', label: 'Net Sales', type: 'number' },
  ], records.map(row => ({
    ...byField ? { field: row.key || null } : { code: row.code, name: row.name },
    first: row.first, last: row.last,
    ...recency && row.last ? { days: (Date.parse(cutoff) - Date.parse(row.last)) / 86400000 } : {},
    invoices: row.invoices, customers: row.customers, products: row.products,
    qty: minorToNumber(toMinor(row.qty, 4), 4), gross: minorToNumber(row.gross, baseDigits),
    credits: minorToNumber(row.credits, baseDigits), total: minorToNumber(row.gross - row.credits, baseDigits),
  })), { count: records.length, total: sumMinor(records, row => row.gross - row.credits, baseDigits) });
}
