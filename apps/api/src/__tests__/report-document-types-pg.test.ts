import { describe, expect, it } from 'vitest';
import { verifyZipEntries } from '../modules/reports/zip-store.js';
import { inflatedPdfStreams } from './pdf-text.helper.js';
import { reportShop } from './report-cutoff.fixture.js';

const sales = ['sales_pivot', 'sales_products_pivot', 'sales_customer_products_pivot'];
const purchases = ['bills_pivot', 'bills_products_pivot', 'bills_supplier_products_pivot', 'bills_nominals_pivot', 'bills_supplier_nominals_pivot'];
const engineId = 'analytical_crosstab';

async function setup() {
  const shop = await reportShop();
  const { read, request, customerId, supplierId, billId, line, past } = shop;
  const { productId } = line;

  await read('platform/addons', { addonKey: 'addon_analytical', enabled: true });

  for (const path of ['customers/' + customerId, 'suppliers/' + supplierId]) {
    const res = await request('masters/' + path, { customFields: ['Trade', 'East', '', ''] }, crypto.randomUUID(), 'PATCH');

    expect(res.status).toBe(200);
  }

  const { invoiceId } = await read<{ invoiceId: string }>('sales/invoices', {
    customerId, invoiceDate: past, lines: [{ ...line, qty: 3 }],
  });

  await read('sales/credits', { invoiceId, creditDate: past, restockType: 'good_stock', lines: [{ productId, qty: 1 }] });
  await read('purchases/credits', { supplierId, billId, creditDate: past, productId, qty: 1, reason: 'Return unit' });

  return shop;
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Report document type selection', () => {
  it('filters posted documents, Product lines and Bill Nominals before signed totals and CSV export', async () => {
    const { report, request, past, customerId, supplierId } = await setup();
    const masterFields = [['Retail', 'Trade'], ['East'], [], []];

    for (const presetName of [...sales, ...purchases]) {
      const sale = sales.includes(presetName);
      const parties = sale ? { customerIds: [customerId] } : { supplierIds: [supplierId] };
      const [invoice, credit] = sale ? ['SI', 'SC'] : ['VI', 'VC'];
      const measureOne = presetName.includes('nominals') ? 'net' : 'amount';
      const base = { engineId, presetName, fromDate: past, toDate: past, measureOne, masterFields, ...parties };
      const creditOnly = { ...base, docTypes: [credit] };
      const both = { ...base, docTypes: [credit, invoice] };
      const negative = sale ? -1000 : -200;
      const net = sale ? 2000 : 2200;
      const credits = await report(creditOnly);
      const mixed = await report(both);

      expect(credits, presetName).toMatchObject([{ annual: negative }]);
      expect(credits).toEqual(await report({ ...base, docType: credit }));
      expect(await report({ ...base, docTypes: [invoice] })).toMatchObject([{ annual: net - negative }]);
      expect(mixed).toMatchObject([{ annual: net }]);
      expect(mixed).toEqual(await report(base));
      expect(await report({ ...both, masterFields: [['Trade'], ['West'], [], []] })).toEqual([]);
      expect(await report({ ...both, [sale ? 'customerIds' : 'supplierIds']: [crypto.randomUUID()] })).toEqual([]);

      if (presetName.includes('products')) {
        expect(await report({ ...both, measureTwo: 'quantity' })).toMatchObject([{ annual: net }, { annual: sale ? 2 : 11 }]);
        expect(await report({ ...both, productIds: [crypto.randomUUID()] })).toEqual([]);
      }

      for (const [input, expected] of [[creditOnly, negative], [both, net]] as const) {
        const csv = await request('reports/export', { ...input, format: 'csv', locale: 'en' });
        const [headers, row, extra] = (await csv.text()).trim().split('\r\n');

        expect(csv.status).toBe(200);
        expect(extra).toBeUndefined();
        expect(row?.split(',')[headers?.split(',').indexOf('Annual Total') ?? -1]).toBe(String(expected));
      }
    }
  });

  it('exports only the signed selection to XLSX and PDF', async () => {
    const { request } = await setup();

    for (const [docTypes, expected] of [[['SC'], -1000], [['SI', 'SC'], 2000]] as const) {
      const input = { engineId, presetName: 'sales_pivot', docTypes, locale: 'en' };
      const xlsx = await request('reports/export', { ...input, format: 'xlsx' });
      const pdf = await request('reports/export', { ...input, format: 'pdf' });

      expect(xlsx.status).toBe(200);
      expect(pdf.status).toBe(200);

      const workbook = verifyZipEntries(Buffer.from(await xlsx.arrayBuffer()));
      const sheet = workbook['xl/worksheets/sheet1.xml'];
      const text = inflatedPdfStreams(Buffer.from(await pdf.arrayBuffer())).join('\n');

      expect(sheet).toContain('<v>' + expected + '</v>');
      expect(text).toContain('(' + expected + ') Tj');
    }
  });

  it('keeps the FX register limited to foreign documents within each selection', async () => {
    const { report, read, line, supplierId, past } = await setup();
    const input = { engineId: 'purchase_payables', presetName: 'fx_bills_detail', supplierIds: [supplierId] };

    await read('purchases/bills', {
      supplierId, billDate: past, currencyCode: 'USD', exchangeRate: '280',
      lines: [{ productId: line.productId, qty: 1, unitCostMajor: '100' }],
    });
    expect(await report({ ...input, docTypes: ['VC'] })).toEqual([]);
    expect(await report({ ...input, docTypes: ['VI', 'VC'] })).toMatchObject([{ docType: 'VI', currency: 'USD', total: 28000 }]);
  });

  it('rejects unknown, conflicting, duplicate, empty and unsupported selections on both endpoints', async () => {
    const { request } = await setup();
    const salesReport = { engineId, presetName: 'sales_pivot' };

    for (const invalid of [
      { docTypes: ['VI'] }, { docTypes: ['SC', 'VI'] }, { docTypes: ['SC', 'SC'] }, { docTypes: ['SR'] },
      { docTypes: ['SI'], docType: 'SC' }, { docTypes: [] }, { docTypes: ['SI'], presetName: 'bills_nominals_pivot' },
      { docTypes: ['SI'], presetName: 'trade_products_pivot' }, { docTypes: ['SC'], presetName: 'receipts_pivot' },
    ]) {
      const payload = { ...salesReport, ...invalid };

      expect((await request('reports/run', payload)).status).toBe(400);
      expect((await request('reports/export', { ...payload, format: 'xlsx' })).status).toBe(400);
    }
  });

  it('keeps the existing document registers, statement and tax views aligned with the scalar filter', async () => {
    const { report } = await setup();

    for (const [engine, presetName, credit] of [
      ['sales_register', 'sales_by_date', 'SC'], ['sales_register', 'sales_batches', 'SC'],
      ['purchase_payables', 'bills_by_date', 'VC'], ['party_statements', 'customer_invoice_statement_detail', 'SC'],
      ['tax_compliance', 'gst_sales_detail', 'SC'], ['tax_compliance', 'gst_sales_lines', 'SC'],
      ['wht_compliance', 'wht_sales_date', 'SC'], ['wht_compliance', 'wht_sales_customer', 'SC'],
      ['wht_compliance', 'wht_bills_date', 'VC'], ['wht_compliance', 'wht_bills_supplier', 'VC'],
    ] as const) {
      const base = { engineId: engine, presetName };
      const all = await report(base);
      const credits = await report({ ...base, docType: credit });

      expect(credits.length, presetName).toBeGreaterThan(0);
      expect(credits, presetName).not.toEqual(all);
      expect(await report({ ...base, docTypes: [credit] }), presetName).toEqual(credits);
      expect(await report({ ...base, docTypes: [credit, credit === 'SC' ? 'SI' : 'VI'] })).toEqual(all);
    }
  });
});
