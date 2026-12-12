import { describe, expect, it } from 'vitest';
import { stockLots, withTenantTx } from '@tezaccount/db';
import { createApp } from '../app.js';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { goodsReceiptFixture } from './goods-receipt.fixture.js';
import { extractPdfText } from './pdf-text.helper.js';
import { db, shop, today } from './workflow-shop.fixture.js';

async function printed(response: Response, thermal = false) {
  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toBe('application/pdf');
  expect(response.headers.get('cache-control')).toContain('no-store');
  const bytes = Buffer.from(await response.arrayBuffer());

  expect(bytes.toString('latin1')).toContain(thermal ? '/MediaBox [0 0 226.77 ' : '/MediaBox [0 0 595.28 ');

  return extractPdfText(bytes);
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Order and dispatch printouts', () => {
  it('prints priced Sales Orders, then the actual dispatch without prices, retaining the cancelled copy', async () => {
    const { request, orgId, customerId, line } = await shop();
    const input = {
      docDate: today, customerId, reference: 'REF-111', notes: 'Gift wrap',
      lines: [{ ...line, qty: 1.25, itemDiscountPct: 10, taxPct: 5 }],
    };
    const doc = async (docType: string) => {
      const result = await request('sales/pipeline', { ...input, docType });

      expect(result.status, await result.clone().text()).toBe(201);

      return (await result.json() as { document: { id: string; docNumber: string } }).document;
    };
    const order = await doc('SO');
    const path = 'sales/orders/' + order.id;
    const orderPdf = await printed(await request(path + '/pdf'));

    for (const text of ['SALES ORDER', order.docNumber, 'Customer One', 'REF-111', 'Gift wrap', 'SKU1', 'Display', '1.25', '1,000.00', '10%', '5%', 'PKR 1,181.25']) {
      expect(orderPdf).toContain(text);
    }

    expect((await request('sales/orders/' + (await doc('SQ')).id + '/pdf')).status).toBe(404);
    const result = await request(path + '/dispatch', { docDate: today, notes: 'Deliver to reception' });
    const { dispatch } = await result.json() as { dispatch: { id: string; docNumber: string } };
    const notePath = 'sales/dispatches/' + dispatch.id + '/pdf';
    const [lot] = await withTenantTx(db, orgId, tx => tx.select().from(stockLots));
    const copy = await printed(await request(notePath + '?template=mini80mm'), true);

    for (const text of ['GOODS DISPATCH NOTE', order.docNumber, dispatch.docNumber, 'Deliver to reception', 'Display', '1.25', lot?.lotCode]) {
      expect(copy).toContain(text);
    }

    expect(copy).not.toMatch(/1,000|1,181|200\.00|PKR|Cost|Rate/);
    const reversal = await request(path + '/dispatch/' + dispatch.id + '/void', { voidDate: today, reason: 'Returned' });

    expect(reversal.status).toBe(200);
    const cancelled = await printed(await request(notePath));

    expect(cancelled).toContain('CANCELLED');
    expect(cancelled).toContain('1.25');
    const other = await shop();

    expect((await other.request(notePath)).status).toBe(404);
    expect((await other.request(path + '/pdf')).status).toBe(404);
    const read = (permissions: Record<string, string[]>, endpoint: string) => createApp({
      db, adminDb: db, resolveSession: async () => ({
        organizationId: orgId, actorId: crypto.randomUUID(), actorRole: 'clerk', canOverrideWarranty: false, permissions,
      }),
    }).request('/api/' + endpoint);

    expect((await read({ sales_orders: ['view'] }, path + '/pdf')).status).toBe(403);
    expect((await read({ sales_orders: ['view', 'print'], gdn: ['view'] }, notePath)).status).toBe(403);
    expect((await read({ sales_orders: ['view'], gdn: ['view', 'print'] }, notePath)).status).toBe(200);
  });

  it('prints only complete accessible Journal Entries and marks reversed copies', async () => {
    const { request, orgId } = await shop();
    const amount = '1500.51';
    const result = await request('accounting/journals', {
      entryDate: today, memo: 'Capital contribution', lines: [
        { accountCode: NOMINAL_CODES.CASH_ON_HAND, debitMajor: amount },
        { accountCode: NOMINAL_CODES.GENERAL_RESERVES, creditMajor: amount },
      ],
    });

    expect(result.status, await result.clone().text()).toBe(201);
    const { journal } = await result.json() as { journal: { id: string; voucherNo: string } };
    const path = 'accounting/journals/' + journal.id;
    const printedEntry = await printed(await request(path + '/pdf'));

    expect(printedEntry).toContain('JOURNAL ENTRY');
    expect(printedEntry).toContain(journal.voucherNo);
    expect(printedEntry).toContain('Capital contribution');
    expect(printedEntry).toContain('Total debit PKR 1,500.51');
    expect(printedEntry).toContain('Total credit PKR 1,500.51');
    const masked = createApp({
      db, adminDb: db, resolveSession: async () => ({
        organizationId: orgId, actorId: crypto.randomUUID(), actorRole: 'manager', canOverrideWarranty: false,
        permissions: { manual_journals: ['view', 'print'] },
      }),
    });

    expect(await (await masked.request('/api/' + path)).json()).toMatchObject({ canPrint: false });
    expect((await masked.request('/api/' + path + '/pdf')).status).toBe(403);
    expect((await request(path + '/reverse', { reversalDate: today, reason: 'Correction' })).status).toBe(201);
    expect(await printed(await request(path + '/pdf'))).toContain('REVERSED');
  });

  it.each([
    ['JPY', '120', '360'], ['KWD', '1.235', '3.705'],
  ])('honours %s precision and cost policy on a Purchase Order', async (currencyCode, unitCostMajor, amount) => {
    const f = await goodsReceiptFixture(3, { currencyCode, unitCostMajor, exchangeRate: '2' });
    const path = '/api/purchases/orders/' + f.sourcePoId + '/pdf';
    const text = await printed(await f.app.request(path));

    for (const term of ['PURCHASE ORDER', 'Parts Supplier', 'Filter', unitCostMajor, currencyCode + ' ' + amount]) {
      expect(text).toContain(term);
    }

    expect(text).not.toContain('JPY 360.');
    const purchase = { purchase_orders: ['view', 'print'] };
    const cost = { cost_visibility: ['view'] };

    expect((await f.appFor(purchase).request(path)).status).toBe(403);
    expect((await f.appFor({ ...cost, purchase_orders: ['view'] }).request(path)).status).toBe(403);
    expect((await f.appFor({ ...cost, ...purchase }).request(path)).status).toBe(200);
    expect((await (await shop()).request(path.slice(5))).status).toBe(404);
  });

  it('persists independent print defaults and accepts one-off overrides', async () => {
    const f = await goodsReceiptFixture();
    const path = '/api/purchases/orders/' + f.sourcePoId + '/pdf';
    const save = (preferences: object) => f.app.request('/api/settings/smart', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ preferences }),
    });

    expect((await save({ purchaseOrderTemplate: 'mini80mm' })).status).toBe(200);
    expect((await save({ salesOrderTemplate: 'a4', dispatchTemplate: 'mini80mm' })).status).toBe(200);
    expect((await save({ dispatchTemplate: 'letter' })).status).toBe(400);
    expect(await (await f.app.request('/api/settings/smart')).json()).toMatchObject({
      preferences: { purchaseOrderTemplate: 'mini80mm', salesOrderTemplate: 'a4', dispatchTemplate: 'mini80mm' },
    });
    await printed(await f.app.request(path), true);
    await printed(await f.app.request(path + '?template=a4'));
    expect((await f.app.request(path + '?template=letter')).status).toBe(400);
  });
});
