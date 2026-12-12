import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { createDb } from '@tezaccount/db';
import { createApp } from '../app.js';
import { loadApiConfig } from '../config/env.js';
import { serializeSafeCsv } from '../modules/reports/ooxml-xlsx.js';
import type { ReportExecutionResult } from '../modules/reports/report-types.js';
import { verifyZipEntries } from '../modules/reports/zip-store.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';

const config = loadApiConfig();
const fromDate = '2026-08-10';
const toDate = '2026-08-12';
const middle = '2026-08-11';
const before = '2026-08-09';
const report = { engineId: 'sales_register', presetName: 'Sale Invoices/Credits (By Date)', fromDate, toDate, basis: 'accrual' };
const columns = ['Date', 'Type', 'Invoice #', 'Customer', 'Subtotal', 'Tax', 'Total', 'Open Balance', 'Status'];

type Filters = Partial<{
  partyId: string; businessUnitId: string; fromDate: string; toDate: string; presetName: string;
  customerIds: string[]; docType: 'SI' | 'SC'; numberFrom: string; numberTo: string;
}>;
type RegisterRow = {
  date: string; docType: string; number: string; customer: string; subtotal: number;
  tax: number; total: number; balance: number; status: string;
};

function readSheet(file: Buffer) {
  const xml = verifyZipEntries(file)['xl/worksheets/sheet1.xml'] ?? '';

  return [...xml.matchAll(/<row [^>]+>(.*?)<\/row>/g)].map(([, content]) =>
    [...(content ?? '').matchAll(/<t>(.*?)<\/t>|<v>(.*?)<\/v>/g)].map(([, label, value]) => label ?? Number(value))
  );
}

function readPdfCells(file: Buffer) {
  const text = [...file.toString('latin1').matchAll(/stream\n([\s\S]*?)\nendstream/g)]
    .map(([, stream]) => inflateSync(Buffer.from(stream ?? '', 'latin1')).toString('latin1')).join('\n');

  return [...text.matchAll(/Tm \((.*?)\) Tj/g)].map(([, cell]) => cell);
}

it('preserves numeric CSV credits while protecting text cells and headers', () => {
  const csv = serializeSafeCsv(
    [{ key: 'customer', label: '=header' }, { key: 'total', label: 'Total', type: 'number' }],
    [{ customer: '=formula', total: -138.05 }, { customer: '-text', total: '-138.05' }]
  );

  expect(csv).toBe("'=header,Total\r\n'=formula,-138.05\r\n'-text,'-138.05");
});

describe.skipIf(!process.env.RUN_PG_TESTS)('Sales Register by Date', () => {
  const adminDb = createDb(config.databaseAdminUrl);
  const db = createDb(config.databaseUrl);

  it('reconciles signed sales, returns and Business Unit balances across the report and all exports', async () => {
    const slug = 'register-' + crypto.randomUUID().slice(0, 12);
    const { org } = await bootstrapTenantOrg(adminDb, { name: slug, slug });
    const actorId = await ensureOrgOwnerUser(adminDb, org.id, slug + '@example.test');
    const app = createApp({
      adminDb, db, nodeEnv: 'test',
      resolveSession: async () => ({ organizationId: org.id, actorId, actorRole: 'owner', isOrgAdmin: true, canOverrideWarranty: true }),
    });

    async function send(path: string, data: object, status: number) {
      const res = await app.request('/api/' + path, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify(data),
      });

      if (res.status !== status) {
        throw new Error(path + ' ' + res.status + ' ' + await res.text());
      }

      return res;
    }

    async function post<T>(path: string, data: object, status = 201) {
      return await (await send(path, data, status)).json() as T;
    }

    async function setupUnit(code: string, isDefault: boolean) {
      const { businessUnit } = await post<{ businessUnit: { id: string } }>('masters/business-units', { code, name: code, isDefault });
      const { product } = await post<{ product: { id: string } }>('masters/products', {
        code, name: code, salePriceMajor: '100', purchaseCostMajor: '10', defaultBusinessUnitId: businessUnit.id,
      });

      await post('inventory/adjustments', {
        direction: 'in', date: before, productId: product.id, qty: 25, unitCostMajor: '10',
      });

      return { businessUnitId: businessUnit.id, productId: product.id };
    }

    const main = await setupUnit('MAIN', true);
    const parts = await setupUnit('PARTS', false);
    const customer = async (name: string) => (await post<{ customer: { id: string } }>('masters/customers', {
      accountNumber: name, businessName: name,
    })).customer.id;
    const ada = await customer('Ada');
    const bea = await customer('Bea');
    const sale = (customerId: string, invoiceDate: string, lines: object[]) =>
      post<{ invoiceNumber: string; invoiceId: string }>('sales/invoices', { customerId, invoiceDate, lines });
    const basic = { ...main, qty: 1, unitPriceMajor: '500', taxRatePct: 0 };

    await post('platform/import', {
      entityType: 'customer_opening_balances', entryDate: fromDate, dryRun: false,
      csvText: 'accountNumber,amount,docNo,divisionCode\nAda,999,INITIAL,MAIN',
    });
    await sale(ada, before, [basic]);

    const first = await sale(ada, fromDate, [
      { ...main, qty: 2, unitPriceMajor: '125.50', taxRatePct: 10 },
      { ...parts, qty: 1, unitPriceMajor: '100', discountPct: 30, taxRatePct: 0 },
    ]);
    const second = await sale(bea, middle, [basic, { ...basic, unitPriceMajor: '14.75' }]);
    const voided = await sale(bea, middle, [basic]);

    await post('sales/invoices/' + voided.invoiceId + '/void', { voidDate: middle, reason: 'Incorrect sale' }, 200);
    const { credit } = await post<{ credit: { creditNumber: string } }>('sales/credits', {
      invoiceId: first.invoiceId, creditDate: toDate, restockType: 'good_stock', lines: [{ productId: main.productId, qty: 1 }],
    });

    await sale(bea, '2026-08-13', [basic]);

    const returned = {
      date: toDate, docType: 'SC', number: credit.creditNumber, customer: 'Ada', status: 'paid',
      subtotal: -125.5, tax: -12.55, total: -138.05, balance: 0,
    };
    const beaSale = {
      date: middle, docType: 'SI', number: second.invoiceNumber, customer: 'Bea', status: 'approved',
      subtotal: 514.75, tax: 0, total: 514.75, balance: 514.75,
    };
    const adaSale = {
      date: fromDate, docType: 'SI', number: first.invoiceNumber, customer: 'Ada', status: 'partially_paid',
      subtotal: 351, tax: 25.1, total: 346.1, balance: 208.05,
    };
    const run = async (filters: Filters) =>
      (await post<{ report: ReportExecutionResult }>('reports/run', { ...report, ...filters }, 200)).report;

    async function check(filters: Filters, rows: RegisterRow[], total: number) {
      const result = await run(filters);

      expect(result.rows).toEqual(rows);
      expect(result.totals).toEqual({ count: rows.length, total });
      expect(result.emptyReason).toBe(rows.length ? 'ok' : 'empty_period');
    }

    async function checkExports(filters: Filters, rows: RegisterRow[], total: number) {
      const download = async (format: string) => Buffer.from(
        await (await send('reports/export', { ...report, ...filters, format }, 200)).arrayBuffer()
      );
      const cells = [columns, ...rows.map(r => [r.date, r.docType, r.number, r.customer, r.subtotal, r.tax, r.total, r.balance, r.status])];

      expect(readSheet(await download('xlsx'))).toEqual(cells);
      expect((await download('csv')).toString()).toBe(cells.map(row => row.join(',')).join('\r\n'));

      const pdf = readPdfCells(await download('pdf'));

      expect(pdf).toContain('count: ' + rows.length + '   |   total: ' + total);
      expect(pdf.slice(pdf.indexOf('Date'), -1)).toEqual(cells.flat().map(String));
    }

    const all = [returned, beaSale, adaSale];
    const mainSale = { ...adaSale, subtotal: 251, total: 276.1, balance: 138.05 };
    const partsSale = { ...adaSale, subtotal: 100, tax: 0, total: 70, balance: 70 };
    const adaMain = { partyId: ada, businessUnitId: main.businessUnitId };

    await check({}, all, 722.8);
    await checkExports({}, all, 722.8);
    await check({ partyId: ada }, [returned, adaSale], 208.05);
    await check({ partyId: bea }, [beaSale], 514.75);
    await check({ toDate: fromDate }, [adaSale], 346.1);
    await check({ fromDate: toDate }, [returned], -138.05);
    await check({ fromDate: toDate, partyId: bea }, [], 0);
    await check({ businessUnitId: main.businessUnitId }, [returned, beaSale, mainSale], 652.8);
    await check({ businessUnitId: parts.businessUnitId }, [partsSale], 70);
    await check(adaMain, [returned, mainSale], 138.05);
    await checkExports(adaMain, [returned, mainSale], 138.05);
    await checkExports({ fromDate: toDate }, [returned], -138.05);

    const customerIds = [ada, bea];
    const credits = { customerIds, docType: 'SC' as const, numberFrom: returned.number.toLowerCase(), numberTo: returned.number };

    await check({ customerIds: [ada, crypto.randomUUID()] }, [returned, adaSale], 208.05);
    await check({ customerIds, docType: 'SI' }, [beaSale, adaSale], 860.85);
    await check({ numberFrom: beaSale.number }, [beaSale], 514.75);
    await check({ numberTo: returned.number }, [returned], -138.05);
    await check({ numberFrom: ' ' + adaSale.number, numberTo: adaSale.number + ' ' }, [adaSale], 346.1);
    await check(credits, [returned], -138.05);
    await checkExports(credits, [returned], -138.05);

    for (const invalid of [
      { numberFrom: 'Z', numberTo: 'A' }, { numberTo: 'X'.repeat(81) }, { numberFrom: '   ' },
      { customerIds, partyId: ada }, { customerIds: ['invalid'] }, { docType: 'VI' },
      { customerIds, engineId: 'party_statements' },
    ]) {
      await send('reports/run', { ...report, ...invalid }, 400);
      await send('reports/export', { ...report, ...invalid, format: 'csv' }, 400);
    }

    const grouped = await run({ ...adaMain, presetName: 'Sale Summary (By Customers)' });

    expect(grouped.rows).toEqual([{ customer: 'Ada', invoiceCount: 1, subtotal: 125.5, tax: 12.55, total: 138.05, balance: 138.05 }]);
    expect(grouped.totals).toEqual({ customers: 1, total: 138.05 });
  });
});
