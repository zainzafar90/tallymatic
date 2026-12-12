import { count, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import {
  createDb, customers, journalEntries, products, documentDrafts, salesInvoices, salesReceipts, stockLots, withTenantTx,
} from '@tezaccount/db';
import { addDaysIso } from '@tezaccount/accounting-core';
import type { DocumentDraftRef } from '@tezaccount/shared';
import { createApp } from '../app.js';
import { loadApiConfig } from '../config/env.js';
import { todayIsoDate, type AuthenticatedContext } from '../infra/tenant-context.js';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { ensureDemoShopSeeded } from '../modules/tenant/seed-demo-shop.js';

describe.skipIf(!process.env.RUN_PG_TESTS)('Saved sales work', () => {
  const config = loadApiConfig();
  const adminDb = createDb(config.databaseAdminUrl);
  const db = createDb(config.databaseUrl);
  const invoiceUrl = '/api/drafts/invoice';
  const receiptUrl = '/api/drafts/receipt';
  const today = todayIsoDate();

  async function setup() {
    const { orgId, ownerUserId } = await ensureDemoShopSeeded(adminDb, db, 'draft-' + crypto.randomUUID());
    const owner: AuthenticatedContext = {
      actorId: ownerUserId, organizationId: orgId, actorRole: 'owner', canOverrideWarranty: true,
    };
    const appFor = (session: Partial<AuthenticatedContext>) =>
      createApp({ db, adminDb, resolveSession: async () => ({ ...owner, ...session }) });
    const app = appFor({});
    const post = (url: string, body: unknown) => app.request(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() }, body: JSON.stringify(body),
    });
    const [customer, product] = await withTenantTx(db, orgId, async tx => Promise.all([
      tx.select().from(customers).where(eq(customers.accountNumber, 'CUS-1001')).then(rows => rows[0]),
      tx.select().from(products).where(eq(products.code, 'ACC-PD-35W')).then(rows => rows[0]),
    ]));

    if (!customer || !product) {
      throw new Error('Missing test fixtures');
    }

    const snapshot = () => withTenantTx(db, orgId, async tx => ({
      invoices: (await tx.select({ n: count() }).from(salesInvoices))[0]?.n ?? 0,
      receipts: (await tx.select({ n: count() }).from(salesReceipts))[0]?.n ?? 0,
      journals: (await tx.select({ n: count() }).from(journalEntries))[0]?.n ?? 0,
      stock: Number((await tx.select().from(stockLots).where(eq(stockLots.productId, product.id)))[0]?.qtyRemainingBase),
    }));

    return { app, appFor, post, snapshot, customerId: customer.id, productId: product.id };
  }

  async function saved(response: Response) {
    expect(response.status, await response.clone().text()).toBe(200);
    const { id, revision } = await response.json() as DocumentDraftRef;

    return { id, revision };
  }

  it('isolates revisions and templates, rolls failed posts back and consumes an invoice draft exactly once', async () => {
    const { app, appFor, post, customerId, productId, snapshot } = await setup();
    const before = await snapshot();
    const payload = {
      kind: 'invoice', customerId,
      hdr: { invoiceDate: today, dueDate: today, reference: 'first', notes: '', priceListId: 'standard', salespersonId: '' },
      settlement: 'now', receipts: [{ id: 'a', mode: 'cash', bank: '', amount: '12.34', notes: '' }],
      lines: [{ key: 'a', productId, qty: '1', unitPrice: '20.01', discountPct: '', taxRatePct: '0', lotId: '', businessUnitId: '' }],
    };
    const request = { name: 'Counter', template: false, payload };
    const first = await saved(await post(invoiceUrl, request));
    const url = invoiceUrl + '/' + first.id;
    const otherOrg = crypto.randomUUID();

    expect((await appFor({ actorId: crypto.randomUUID() }).request(url)).status).toBe(404);
    expect((await appFor({ organizationId: otherOrg }).request(url)).status).toBe(404);
    expect((await appFor({ actorRole: 'clerk', permissions: { tranche_receipts: ['add'] } }).request(url)).status).toBe(403);
    expect(await withTenantTx(db, otherOrg, tx => tx.select().from(documentDrafts))).toEqual([]);
    expect((await app.request(url)).status).toBe(200);

    const updated = await saved(await post(invoiceUrl, { ...request, name: 'Changed', source: first }));

    expect(updated).toEqual({ id: first.id, revision: 2 });
    expect((await post(invoiceUrl, { ...request, source: first })).status).toBe(409);
    expect((await app.request(url + '?revision=1', { method: 'DELETE' })).status).toBe(409);
    const template = await saved(await post(invoiceUrl, { ...request, template: true }));
    const templateUrl = invoiceUrl + '/' + template.id;

    expect(await (await app.request(templateUrl)).json()).toMatchObject({
      template: true, payload: { settlement: 'later', receipts: [], hdr: { reference: '', invoiceDate: '', dueDate: '' } },
    });
    expect(await snapshot()).toEqual(before);

    const invoice = { customerId, invoiceDate: today, lines: [{ productId, qty: 1, unitPriceMajor: '20.01' }], draft: updated };

    for (const draft of [template, first]) {
      expect((await post('/api/sales/invoices', { ...invoice, draft })).status).toBe(409);
    }

    expect((await post('/api/sales/invoices', { ...invoice, expectedTotalMinor: '1' })).status).toBe(409);
    expect((await app.request(url)).status).toBe(200);
    expect(await snapshot()).toEqual(before);

    const responses = await Promise.all([post('/api/sales/invoices', invoice), post('/api/sales/invoices', invoice)]);

    for (const res of responses) {
      expect(res.status, await res.clone().text()).toBe(201);
    }

    const results = await Promise.all(responses.map(res => res.json() as Promise<{ invoiceId: string; replayed: boolean }>));

    expect(results[0]?.invoiceId).toBe(results[1]?.invoiceId);
    expect(results.filter(row => row.replayed)).toHaveLength(1);
    expect((await app.request(url)).status).toBe(404);
    expect((await post('/api/sales/invoices', { ...invoice, notes: 'Changed' })).status).toBe(409);
    expect(await snapshot()).toEqual({ ...before, invoices: before.invoices + 1, journals: before.journals + 1, stock: before.stock - 1 });
    expect((await app.request(templateUrl + '?revision=1', { method: 'DELETE' })).status).toBe(200);
    expect(await (await app.request(invoiceUrl)).json()).toMatchObject({ drafts: [] });
  });

  it('preserves receipt input and serializes competing receipt and Post-Dated Cheque submissions', async () => {
    const { app, post, snapshot, customerId } = await setup();
    const before = await snapshot();
    const values = {
      customerId, amount: '23.45', paymentDate: today, method: 'cash', wht: '', bankCode: '', chequeNo: '',
      chequeBank: '', chequeDate: today, notes: '', splitMode: 'pro_rata',
    };
    const request = { name: 'Incoming', template: false, payload: { kind: 'receipt', values, picks: {} } };
    const draft = await saved(await post(receiptUrl, request));
    const payment = { customerId, amountMajor: values.amount, paymentDate: today, paymentMode: 'cash', draft };
    const cheque = {
      partyId: customerId, amountMajor: values.amount, direction: 'PDCR', chequeNumber: 'D123', issuingBankName: 'Bank',
      bankAccountCode: NOMINAL_CODES.CURRENT_BANK, chequeDate: addDaysIso(today, 1), depositDate: addDaysIso(today, 1), draft,
    };

    expect(await (await app.request(receiptUrl + '/' + draft.id)).json()).toMatchObject({ payload: { values } });
    expect((await post(receiptUrl, { ...request, template: true })).status).toBe(400);
    expect(await snapshot()).toEqual(before);
    expect((await post('/api/sales/tranches', payment)).status).toBe(201);
    expect(await (await post('/api/sales/tranches', payment)).json()).toMatchObject({ replayed: true });
    expect((await post('/api/banking/pdcs', cheque)).status).toBe(409);
    const next = await saved(await post(receiptUrl, request));
    const pdc = { ...cheque, draft: next };
    const result = await post('/api/banking/pdcs', pdc);

    expect(result.status, await result.clone().text()).toBe(201);
    expect(await (await post('/api/banking/pdcs', pdc)).json()).toMatchObject({ replayed: true });
    expect((await post('/api/sales/tranches', { ...payment, draft: next })).status).toBe(409);
    expect(await snapshot()).toEqual({ ...before, receipts: before.receipts + 1, journals: before.journals + 1 });
  });
});
