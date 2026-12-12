import { and, eq, inArray, sql } from 'drizzle-orm';
import { products, salesInvoiceLines as line, type TezAccountTx } from '@tezaccount/db';
import { resolveOrgBaseCurrencyTx } from '../fx/fx-context.helper.js';
import { minorToNumber } from '@tezaccount/shared';
import { reportProductFilterTx } from './report-product-filter.js';
import { queryTaxDocumentsTx } from '../tax/tax-documents.query.js';
import { groupRows, reportTable, sumMinor } from './report-table.js';
import type { ReportRunRequest } from './report-types.js';

type Document = Awaited<ReturnType<typeof queryTaxDocumentsTx>>[number];
type Amounts = Pick<Document, 'taxable' | 'tax' | 'total'>;

const amountColumns = [
  { key: 'taxable', label: 'Taxable Base', type: 'number' },
  { key: 'tax', label: 'Tax Amount', type: 'number' },
  { key: 'total', label: 'Gross Total', type: 'number' },
] as const;
const date = { key: 'date', label: 'Date' };
const document = [{ key: 'docType', label: 'Type' }, { key: 'docNumber', label: 'Document #' }];
const party = [{ key: 'account', label: 'Account #' }, { key: 'party', label: 'Party' }, { key: 'ntn', label: 'NTN' }, { key: 'stn', label: 'STN' }];

function amounts(group: Amounts[], baseDigits: number) {
  const totals = {
    taxable: sumMinor(group, r => r.taxable, baseDigits), tax: sumMinor(group, r => r.tax, baseDigits), total: sumMinor(group, r => r.total, baseDigits),
  };

  return totals;
}

function gstTotals(docs: Document[], baseDigits: number) {
  const sales = docs.filter(d => d.docType === 'SI' || d.docType === 'SC');
  const bills = docs.filter(d => d.docType === 'VI' || d.docType === 'VC');
  const output = sales.reduce((sum, d) => sum + d.tax, 0n);
  const input = bills.reduce((sum, d) => sum + d.tax, 0n);
  const netPayable = minorToNumber(output - input, baseDigits);

  const totals = {
    salesBase: sumMinor(sales, d => d.taxable, baseDigits), purchaseBase: sumMinor(bills, d => d.taxable, baseDigits),
    outputGst: minorToNumber(output, baseDigits), inputGst: minorToNumber(input, baseDigits), netPayable,
  };

  return totals;
}

async function salesLines(tx: TezAccountTx, req: ReportRunRequest, docs: Document[], summary: boolean, baseDigits: number) {
  const lines = [];
  const movements = groupRows(docs, d => d.id);
  const filter = await reportProductFilterTx(tx, req);
  const rate = { key: 'rate', label: 'Rate %', type: 'number' } as const;

  for (let i = 0; i < movements.length; i += 10000) {
    const chunk = new Map(movements.slice(i, i + 10000).map(group => [group[0].id, group]));
    const items = await tx.select({
      id: line.invoiceId, position: line.lineNo, bps: line.taxBps, tax: line.taxMinor, total: line.lineTotalMinor,
      code: sql<string>`coalesce(${line.soldProductCode}, ${products.code})`,
      product: sql<string>`coalesce(${line.soldProductName}, ${products.name})`, hsCode: products.hsCode,
    }).from(line).innerJoin(products, and(eq(products.id, line.productId), eq(products.organizationId, req.organizationId)))
      .where(and(
        eq(line.organizationId, req.organizationId), inArray(line.invoiceId, [...chunk.keys()]),
        filter
      )).orderBy(line.invoiceId, line.lineNo);

    for (const item of items) {
      for (const doc of chunk.get(item.id) ?? []) {
        const sign = BigInt(doc.sign);

        lines.push({
          ...item, party: doc.party, date: doc.date, docNumber: doc.docNumber, docType: doc.docType,
          tax: sign * item.tax, taxable: sign * (item.total - item.tax), total: sign * item.total,
        });
      }
    }
  }

  lines.sort((a, b) => a.bps - b.bps || a.date.localeCompare(b.date) || a.docNumber.localeCompare(b.docNumber) || a.position - b.position);

  if (summary) {
    return reportTable(req, [rate, { key: 'count', label: 'Lines', type: 'number' }, ...amountColumns],
      groupRows(lines, l => String(l.bps)).map(group => ({
        rate: group[0].bps / 100, count: group.length, ...amounts(group, baseDigits),
      })), amounts(lines, baseDigits));
  }

  return reportTable(req, [
    rate, date, ...document, { key: 'party', label: 'Customer' }, { key: 'position', label: 'Line', type: 'number' },
    { key: 'code', label: 'SKU' }, { key: 'product', label: 'Product' }, { key: 'hsCode', label: 'HS Code' }, ...amountColumns,
  ], lines.map(({ id: _id, bps, ...row }) => ({ ...row, rate: bps / 100, ...amounts([row], baseDigits) })), amounts(lines, baseDigits));
}

export async function gstReport(tx: TezAccountTx, req: ReportRunRequest, variant: string) {
  const { baseDigits } = await resolveOrgBaseCurrencyTx(tx, req.organizationId);
  const sales = variant.startsWith('gst_sales_');
  const bills = variant.startsWith('gst_bills_');
  const docs = [
    ...bills ? [] : await queryTaxDocumentsTx(tx, 'sales', req, 'movements'),
    ...sales ? [] : await queryTaxDocumentsTx(tx, 'purchases', req, 'movements'),
  ].sort((a, b) => a.date.localeCompare(b.date) || a.docNumber.localeCompare(b.docNumber) || a.id.localeCompare(b.id));

  if (variant === 'gst_sales_rate' || variant === 'gst_sales_lines') {
    return salesLines(tx, req, docs, variant === 'gst_sales_rate', baseDigits);
  }

  if (variant === 'gst_annual') {
    return reportTable(req, [
      { key: 'month', label: 'Month' }, { key: 'salesBase', label: 'Sales Base', type: 'number' },
      { key: 'outputGst', label: 'Output GST', type: 'number' }, { key: 'purchaseBase', label: 'Purchase Base', type: 'number' },
      { key: 'inputGst', label: 'Input GST', type: 'number' }, { key: 'netPayable', label: 'Net Payable', type: 'number' },
    ], groupRows(docs, d => d.date.slice(0, 7)).map(group => ({
      month: group[0].date.slice(0, 7), ...gstTotals(group, baseDigits),
    })), gstTotals(docs, baseDigits));
  }

  if (variant.endsWith('_detail')) {
    return reportTable(req, [
      date, ...document, { key: 'reference', label: 'Reference' }, ...party, ...amountColumns,
    ], docs.map(({ id: _id, partyId: _party, sign: _sign, ...row }) => ({ ...row, ...amounts([row], baseDigits) })), sales || bills ? amounts(docs, baseDigits) : gstTotals(docs, baseDigits));
  }

  const daily = variant.endsWith('_daily');
  const rows = groupRows(docs, d => daily ? d.date : d.partyId).map(group => {
    const { date, account, party, ntn, stn } = group[0];

    return { ...daily ? { date } : { account, party, ntn, stn }, count: group.length, ...amounts(group, baseDigits) };
  });

  return reportTable(req, [
    ...daily ? [date] : party, { key: 'count', label: 'Documents', type: 'number' }, ...amountColumns,
  ], rows, amounts(docs, baseDigits));
}
