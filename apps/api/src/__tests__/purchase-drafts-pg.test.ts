import { describe, expect, it } from 'vitest';
import type { DocumentDraftPayload, DocumentDraftRef } from '@tezaccount/shared';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { goodsReceiptFixture, receivedBill } from './goods-receipt.fixture.js';

type Fixture = Awaited<ReturnType<typeof goodsReceiptFixture>>;

async function save(f: Fixture, payload: DocumentDraftPayload, template = false, source?: DocumentDraftRef) {
  const res = await f.app.request('/api/drafts/' + payload.kind, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ payload, name: 'Unfinished', template, source }),
  });

  expect(res.status, await res.clone().text()).toBe(200);
  const { id, revision } = await res.json() as DocumentDraftRef;

  return { id, revision };
}

function billFields(f: Fixture) {
  return {
    kind: 'bill' as const, sourcePoId: f.sourcePoId, supplierId: f.supplierId,
    hdr: { billDate: f.date, dueDate: f.date, reference: 'INV-01', notes: 'Retain this' },
    fxFields: { currencyCode: 'PKR', exchangeRate: '1', shipmentRef: 'S1' },
    prodRows: [{
      key: 'original', productId: f.productId, qty: '1', unitCost: '10.01', taxRatePct: '0', lotCode: 'A',
      serialNumber: 'F-001', shelfExpiryDate: f.date, warrantyDays: '90',
    }],
    expRows: [], settlement: 'now' as const, pay: { amount: '10', bank: NOMINAL_CODES.CURRENT_BANK, mode: 'bank_transfer' },
  };
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Purchase drafts', () => {
  it('posts a receipt from its latest saved revision once, then clears the matching bill and payment drafts', async () => {
    const f = await goodsReceiptFixture();
    const { supplierId, date, receive, post, balances, app } = f;
    const orderLineId = receive(6).lines[0]?.orderLineId;

    if (!orderLineId) {
      throw new Error('Missing source Purchase Order line');
    }

    const fields = {
      kind: 'goods_receipt' as const, supplierId, sourcePoId: f.sourcePoId, date, notes: '',
      lines: [{ orderLineId, expectedReceived: 0, qty: '6', lotCode: '', serialNumber: '', expiry: '', warrantyUntil: '' }],
    };
    const old = await save(f, fields);
    const draft = await save(f, fields, false, old);

    expect((await post('goods-receipts', { ...receive(6), draft: old })).status).toBe(409);
    expect((await post('goods-receipts', { ...receive(1, 1), draft })).status).toBe(409);
    expect((await app.request('/api/drafts/goods_receipt/' + draft.id)).status).toBe(200);
    await balances(10, 0, 0, 0n, 0n, 0n);
    const receipt = { ...receive(6), draft };
    const body = await receivedBill(await post('goods-receipts', receipt), f, 4);

    expect(await (await post('goods-receipts', receipt)).json()).toMatchObject({ replayed: true });
    expect((await app.request('/api/drafts/goods_receipt/' + draft.id)).status).toBe(404);

    const billDraft = await save(f, {
      ...billFields(f), receipt: { id: body.sourceReceiptId, lines: [{ id: body.lines[0]?.receiptLineId ?? '', expectedBilled: 0 }] },
    });
    const bill = { ...body, draft: billDraft };

    expect((await post('bills', { ...bill, sourceReceiptId: f.sourcePoId })).status).toBe(409);
    expect((await post('bills', bill)).status).toBe(201);
    expect(await (await post('bills', bill)).json()).toMatchObject({ replayed: true });
    expect((await app.request('/api/drafts/bill/' + billDraft.id)).status).toBe(404);
    const paymentDraft = await save(f, {
      kind: 'payment', supplierId, paymentDate: date, paymentMode: 'bank_transfer', cashMajor: '10.01', whtPreset: '0', whtMajor: '0',
      bankCode: NOMINAL_CODES.CURRENT_BANK, allocationMode: 'pro_rata', currencyCode: 'PKR', exchangeRate: '', notes: '',
    });
    const payment = { supplierId, paymentDate: date, amountMajor: '10.01', bankAccountCode: NOMINAL_CODES.CURRENT_BANK, draft: paymentDraft };

    await balances(10, 6, 4, 6006n, 2002n, 4004n);
    expect((await post('payments', payment)).status).toBe(201);
    expect(await (await post('payments', payment)).json()).toMatchObject({ replayed: true });
    expect((await app.request('/api/drafts/payment/' + paymentDraft.id)).status).toBe(404);
    await balances(10, 6, 4, 6006n, 2002n, 3003n);
  });

  it('keeps bill templates reusable without dates, linked stock, serials or settlement data', async () => {
    const f = await goodsReceiptFixture();
    const template = await save(f, {
      ...billFields(f), receipt: { id: f.sourcePoId, lines: [{ id: f.productId, expectedBilled: 0 }] },
    }, true);
    const read = () => f.app.request('/api/drafts/bill/' + template.id);

    expect(await (await read()).json()).toMatchObject({
      template: true, payload: {
        sourcePoId: '', hdr: { billDate: '', dueDate: '', reference: '', notes: 'Retain this' },
        fxFields: { exchangeRate: '', shipmentRef: '' },
        prodRows: [{ key: 'p-0', productId: f.productId, serialNumber: '', lotCode: '', shelfExpiryDate: '' }],
        settlement: 'later', pay: { amount: '', bank: '' },
      },
    });
    expect((await (await read()).json() as { payload: object }).payload).not.toHaveProperty('receipt');
    const bill = { supplierId: f.supplierId, billDate: f.date, lines: [{ productId: f.productId, qty: 1 }] };

    expect((await f.post('bills', { ...bill, draft: template })).status).toBe(409);
    expect((await read()).status).toBe(200);
    await f.balances(10, 0, 0, 0n, 0n, 0n);
  });
});
