import { describe, expect, it } from 'vitest';
import { shop, today } from './workflow-shop.fixture.js';

interface Row {
  id: string;
  docNumber: string;
  total: number;
  totalQty: number;
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Quotations register', () => {
  it('combines Customer, mobile, date, status, number, Doc No. and exact Total filters before paging', async () => {
    const { request, customerId, line, past } = await shop();
    const buyer = await request('masters/customers', {
      accountNumber: 'CUS2', businessName: 'Ace Dealer', mobile: '0300-123 4567', phone: '04123333333',
    });

    expect(buyer.status, await buyer.clone().text()).toBe(201);
    const dealerId = ((await buyer.json()) as { customer: { id: string } }).customer.id;

    async function create(customer: string, reference: string, unitPriceMajor: string, qty = 1, docDate = today, docType = 'SQ') {
      const res = await request('sales/pipeline', {
        customerId: customer, docDate, docType, reference, lines: [{ ...line, qty, unitPriceMajor }],
      });

      expect(res.status, await res.clone().text()).toBe(201);

      return ((await res.json()) as { document: Row }).document;
    }

    async function list(filters: Record<string, string> = {}) {
      const res = await request('sales/quotes?' + new URLSearchParams(filters));

      expect(res.status, await res.clone().text()).toBe(200);

      return (await res.json()) as { totalQuotations: number; quotations: Row[] };
    }

    const old = await create(customerId, 'A1', '99.99', 1, past);
    const first = await create(dealerId, 'Mix%_1', '50.01', 2);
    const second = await create(customerId, 'MixXY1', '100.02');
    const third = await create(dealerId, 'B1', '100.03');

    await create(dealerId, 'Mix%_1', '100.02', 1, today, 'SO');
    expect((await request('sales/quotes/' + third.id + '/reject', {})).status).toBe(200);

    const ids = async (params: Record<string, string>) => (await list(params)).quotations.map(row => row.id);
    const range = { minAmount: '100.02', maxAmount: '100.02' };
    const numbers = { numberFrom: first.docNumber.toLowerCase(), numberTo: second.docNumber.toLowerCase() };
    const tied = [first.id, second.id].sort();

    expect((await list()).totalQuotations).toBe(4);
    expect(await ids({ ...range, sortBy: 'total' })).toEqual(tied);
    expect(await ids({ ...numbers, sortBy: 'number', sortDir: 'desc' })).toEqual([second.id, first.id]);
    expect(await ids({ docNo: 'mix%_' })).toEqual([first.id]);
    expect(await ids({ q: '123 4567', sortBy: 'number' })).toEqual([first.id, third.id]);
    expect(await ids({ mobile: '0412' })).toEqual([]);
    expect(await ids({ mobile: '03001234', sortBy: 'status' })).toEqual([first.id, third.id]);
    expect(await ids({ customerId: dealerId, status: 'rejected' })).toEqual([third.id]);
    expect(await ids({ dateFrom: past, dateTo: past })).toEqual([old.id]);
    expect(await ids({ sortBy: 'customer', sortDir: 'desc', dateFrom: today, limit: '1' })).toEqual([second.id]);
    expect(await ids({ sortBy: 'reference', limit: '1' })).toEqual([old.id]);
    expect(await ids({ sortBy: 'qty', sortDir: 'desc', limit: '1' })).toEqual([first.id]);
    expect(await ids({ sortBy: 'date', limit: '1' })).toEqual([old.id]);
    expect(await ids({
      ...range, ...numbers, dateFrom: today, dateTo: today, status: 'in_progress', docNo: 'mix',
      customerIds: [customerId, dealerId].join(','), mobile: '123-4567',
    })).toEqual([first.id]);

    for (const [index, id] of tied.entries()) {
      const page = await list({ ...range, sortBy: 'total', limit: '1', offset: String(index) });

      expect(page.totalQuotations).toBe(2);
      expect(page.quotations).toMatchObject([{ id, total: 100.02 }]);
    }

    for (const query of ['minAmount=1.009', 'minAmount=1&maxAmount=0', 'numberFrom=b&numberTo=A', 'sortBy=cost']) {
      expect((await request('sales/quotes?' + query)).status).toBe(400);
    }
  });
});
