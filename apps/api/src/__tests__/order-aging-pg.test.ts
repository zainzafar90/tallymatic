import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { salesOrderLines, withTenantTx } from '@tezaccount/db';
import { reportFilters } from '@tezaccount/shared';
import type { ReportExecutionResult } from '../modules/reports/report-types.js';
import { settlementShop } from './settlement-history.fixture.js';
import { db, today } from './workflow-shop.fixture.js';

const engineId = 'order_pipeline';
const quotation = 'sq_aged_pending';
const order = 'so_aged_pending';

async function setup() {
  const fixture = await settlementShop();
  const { post, line, customerId, past, orgId } = fixture;
  const create = async (docType: 'SQ' | 'SO', docDate = past, lines = [line]) =>
    (await post<{ document: { id: string } }>('sales/pipeline', { docType, docDate, customerId, lines })).document.id;
  const run = async (presetName: string, filters = {}) =>
    (await post<{ report: ReportExecutionResult }>('reports/run', { engineId, presetName, ...filters })).report;
  const quantities = (id: string) => withTenantTx(db, orgId, tx => tx
    .select({ ordered: salesOrderLines.qtyOrdered, billed: salesOrderLines.qtyInvoiced })
    .from(salesOrderLines).where(eq(salesOrderLines.orderId, id)));

  return { ...fixture, create, run, quantities };
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Currently open Sales Quotations and Sales Orders', () => {
  it('ages individual lines through today, filters inclusive document dates and exports the reference date', async () => {
    const { create, run, request, line, customerId, past, middle, snapshot } = await setup();
    const future = new Date(Date.parse(today) + 86400000).toISOString().slice(0, 10);
    const fields = ['Retail', 'East', 'Desk', 'A'];
    const patch = await request('masters/customers/' + customerId, { customFields: fields }, crypto.randomUUID(), 'PATCH');

    expect(patch.status).toBe(200);
    await create('SQ', past, [line, { ...line, qty: 2 }]);
    await create('SQ', today);
    await create('SQ', future);
    await create('SO', middle);

    const before = await snapshot();
    const filters = { fromDate: past, toDate: past, partyId: customerId, masterFields: fields.map(value => [value]) };
    const report = await run(quotation, filters);

    expect(report.title).toContain('Currently Open');
    expect(report.totals).toEqual({ orders: 1 });
    expect(report.rows).toMatchObject([
      { type: 'SQ', date: past, ageDate: today, ageDays: 4, ordered: 1, total: 1000, status: 'in_progress' },
      { type: 'SQ', date: past, ageDate: today, ageDays: 4, ordered: 2, total: 2000, status: 'in_progress' },
    ]);
    expect((await run(quotation, { toDate: future })).rows).toMatchObject([{ ageDays: 0 }, { ageDays: 4 }, { ageDays: 4 }]);
    expect((await run(order)).rows).toMatchObject([{ type: 'SO', date: middle, ageDate: today, ageDays: 2 }]);

    for (const presetName of [quotation, order]) {
      for (const filter of [{ partyId: crypto.randomUUID() }, { masterFields: [[], [], [], ['B']] }, { fromDate: future }]) {
        expect((await run(presetName, filter)).rows).toEqual([]);
      }
    }

    const input = { engineId, presetName: quotation, ...filters, format: 'csv' };
    const csv = await request('reports/export', input);
    const [headers, first] = (await csv.text()).split('\r\n');
    const roman = await request('reports/export', { ...input, locale: 'roman' });

    expect(csv.status).toBe(200);
    expect(headers).toContain('Age Calculated On,Document Age (Days)');
    expect(headers).toContain('Current Status');
    expect(first).toContain([past, today, 4].join(','));
    expect(roman.status).toBe(200);
    expect(await roman.text()).toContain('Umar Ka Hisab Is Din Tak,Dastavez ki Umar (Din)');
    expect(await snapshot()).toEqual(before);
  });

  it('shows present fulfillment even for older document ranges and tracks billing on the converted Sales Order', async () => {
    const { create, run, post, past, quantities, request } = await setup();
    const quoteId = await create('SQ');
    const { order: converted } = await post<{ order: { id: string } }>('sales/quotes/' + quoteId + '/convert', {});
    const path = 'sales/orders/' + converted.id;
    const dates = { fromDate: past, toDate: past };

    expect(reportFilters(engineId, order).statuses).toEqual(['approved', 'partially_dispatched', 'dispatched', 'partially_invoiced']);
    expect((await request('reports/run', { engineId, presetName: order, status: 'completed' })).status).toBe(400);
    expect((await run(quotation, dates)).rows).toEqual([]);
    expect((await run(order, dates)).rows).toMatchObject([{ status: 'approved', date: past, ageDays: 4, open: 1, unbilled: 0 }]);
    await post(path + '/dispatch', { docDate: today });
    expect((await run(order, { ...dates, status: 'approved' })).rows).toEqual([]);
    expect((await run(order, dates)).rows).toMatchObject([{ status: 'dispatched', ageDays: 4, open: 0, unbilled: 1 }]);

    const { invoiceId } = await post<{ invoiceId: string }>(path + '/invoice', { invoiceDate: today });

    expect((await run(order, dates)).rows).toEqual([]);
    expect(await quantities(quoteId)).toEqual([{ ordered: '1.0000', billed: '0.0000' }]);
    expect(await quantities(converted.id)).toEqual([{ ordered: '1.0000', billed: '1.0000' }]);
    await post('sales/invoices/' + invoiceId + '/void', { voidDate: today, reason: 'Price correction' });
    expect((await run(order, dates)).rows).toMatchObject([{ status: 'approved', ageDays: 4, open: 1, unbilled: 0 }]);
    expect((await run(quotation, dates)).rows).toEqual([]);
  });

  it('tracks rejection, reopening, direct approval and voiding with the same quotation date', async () => {
    const { create, run, post, past, request, quantities } = await setup();
    const id = await create('SQ');
    const path = 'sales/quotes/' + id;
    const current = async () => (await run(quotation, { toDate: past })).rows;

    expect(reportFilters(engineId, quotation).statuses).toEqual(['in_progress', 'accepted', 'awaiting_acceptance']);
    expect((await request('reports/run', { engineId, presetName: quotation, status: 'rejected' })).status).toBe(400);
    await post(path + '/reject', {});
    expect(await current()).toEqual([]);
    await post(path + '/reopen', {});
    expect(await current()).toMatchObject([{ status: 'in_progress', ageDays: 4 }]);

    const { invoice } = await post<{ invoice: { id: string } }>(path + '/approve', { invoiceDate: today });

    expect(await current()).toEqual([]);
    expect(await quantities(id)).toEqual([{ ordered: '1.0000', billed: '1.0000' }]);
    await post('sales/invoices/' + invoice.id + '/void', { voidDate: today, reason: 'Price correction' });
    expect(await current()).toMatchObject([{ status: 'in_progress', ageDays: 4 }]);
    expect(await quantities(id)).toEqual([{ ordered: '1.0000', billed: '0.0000' }]);
  });
});
