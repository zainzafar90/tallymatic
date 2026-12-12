import { and, eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  accounts, createDb, customers, salesInvoices, salesReceipts, supplierBills, supplierPayments, suppliers, withTenantTx,
} from '@tezaccount/db';
import type { TradeRegister } from '@tezaccount/shared';
import { createApp } from '../app.js';
import { loadApiConfig } from '../config/env.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';

describe.skipIf(!process.env.RUN_PG_TESTS)('All Sales and Purchases', () => {
  const config = loadApiConfig();
  const adminDb = createDb(config.databaseAdminUrl);
  const db = createDb(config.databaseUrl);
  const customerId = crypto.randomUUID();
  const supplierId = crypto.randomUUID();
  const date = '2026-10-02';
  let organizationId: string;
  let actorId: string;

  function request(path: string, resources?: string[], hideCostAndMargin = false) {
    const app = createApp({
      db, adminDb, resolveSession: async () => ({
        organizationId, actorId, actorRole: resources ? 'clerk' : 'owner',
        isOrgAdmin: !resources, canOverrideWarranty: false, hideCostAndMargin,
        permissions: resources && Object.fromEntries(resources.map(key => [key, ['view']])),
      }),
    });

    return app.request('/api/' + path);
  }

  async function read(path: string, resources?: string[], hideCostAndMargin = false) {
    const result = await request(path, resources, hideCostAndMargin);

    expect(result.status, await result.clone().text()).toBe(200);

    return await result.json() as TradeRegister;
  }

  beforeAll(async () => {
    const slug = 'trade-' + crypto.randomUUID().slice(0, 10);
    const { org } = await bootstrapTenantOrg(adminDb, { name: 'Mixed registers', slug });

    organizationId = org.id;
    actorId = await ensureOrgOwnerUser(adminDb, org.id, slug + '@example.test');
    await withTenantTx(db, organizationId, async tx => {
      const [bank] = await tx.select().from(accounts).where(
        and(eq(accounts.organizationId, organizationId), eq(accounts.isBankOrCash, true))
      ).limit(1);

      if (!bank) {
        throw new Error('Missing bank');
      }

      const alpha = { organizationId, businessName: 'Alpha', mobile: '92112', accountNumber: 'C-01', customFields: ['City', 'Retail'] };
      const second = crypto.randomUUID();

      await tx.insert(customers).values([
        { ...alpha, id: customerId },
        { ...alpha, id: second, accountNumber: 'C-02', businessName: 'Bravo', mobile: '80222', customFields: ['North'] },
      ]);
      await tx.insert(suppliers).values({ ...alpha, id: supplierId });

      const invoice = {
        organizationId, customerId, invoiceDate: date, dueDate: date, totalMinor: 901n, subtotalMinor: 901n, balanceDueMinor: 901n,
      };
      const payment = {
        organizationId, bankAccountId: bank.id, totalSettledMinor: 800n, cashAmountMinor: 750n, whtAmountMinor: 50n, unallocatedMinor: 25n,
      };

      await tx.insert(salesInvoices).values([
        { ...invoice, invoiceNumber: 'SI-01', reference: 'ABC%_123' },
        { ...invoice, invoiceNumber: 'SI-02', customerId: second, invoiceDate: '2026-10-04', status: 'voided' },
        { ...invoice, invoiceNumber: 'SC-03', docType: 'SC', creditedMinor: 501n, balanceDueMinor: 0n, status: 'paid' },
      ]);
      await tx.insert(salesReceipts).values({ ...payment, customerId, voucherNo: 'SR-01', receiptDate: '2026-10-03' });

      const bill = { organizationId, supplierId, dueDate: date, billDate: date, subtotalMinor: 1245n, totalMinor: 1245n };

      await tx.insert(supplierBills).values([
        { ...bill, billNumber: 'VI-01', balanceDueMinor: 1245n, currencyCode: 'USD' },
        { ...bill, billNumber: 'VC-02', docType: 'VC', balanceDueMinor: 0n },
      ]);
      await tx.insert(supplierPayments).values([
        { ...payment, supplierId, voucherNo: 'VP-03', paymentDate: date, cashAmountMinor: 800n, whtAmountMinor: 0n },
        { ...payment, supplierId, voucherNo: 'VPW-04', docType: 'VPW', paymentDate: date, totalSettledMinor: 801n, whtAmountMinor: 51n },
      ]);
    });
  });

  it('pages a complete global order and returns exact minor amounts, remaining credit and unallocated money', async () => {
    const result = await read('sales/all');

    expect(result.count).toBe(4);
    expect(result.rows.slice(0, 2)).toMatchObject([
      { number: 'SI-02', remainingMinor: null, status: 'voided' },
      { number: 'SR-01', totalMinor: '800', remainingMinor: '25' },
    ]);
    expect(result.rows.find(r => r.kind === 'SC')?.remainingMinor).toBe('400');

    const second = await read('sales/all?limit=2&offset=2');

    expect(second.count).toBe(4);
    expect(second.rows).toEqual(result.rows.slice(2));
    expect(await read('sales/all?limit=2&offset=6')).toMatchObject({ count: 4, rows: [] });
    expect((await read('purchases/all?sortBy=total&sortDir=asc')).rows[0]).toMatchObject({ kind: 'VP', totalMinor: '800' });
    expect((await read('purchases/all?kind=VPW')).rows).toMatchObject([{ kind: 'VPW', totalMinor: '801', remainingMinor: '25' }]);
    expect((await read('purchases/all?kind=VI')).rows[0]).toMatchObject({ currency: 'USD', totalMinor: '1245' });
  });

  it('intersects parties, custom fields, amount or balance, dates and literal reference searches', async () => {
    const fields = encodeURIComponent(JSON.stringify([['City', 'North'], ['Retail'], [], []]));

    expect((await read('sales/all?masterFields=' + fields)).count).toBe(3);
    expect((await read('sales/all?partyIds=' + customerId + '&dateFrom=2026-10-03&minAmount=8&maxAmount=8')).count).toBe(1);
    expect((await read('sales/all?q=%25_')).count).toBe(1);
    expect((await read('sales/all?q=92112&minBalance=4&maxBalance=4')).rows[0]?.kind).toBe('SC');
    expect((await read('purchases/all?partyIds=' + supplierId + '&minBalance=12.45')).count).toBe(1);
    expect((await read('purchases/all?partyIds=' + crypto.randomUUID())).count).toBe(0);
    expect((await request('sales/all?kind=VP')).status).toBe(400);
    expect((await request('sales/all?minBalance=10&maxBalance=9')).status).toBe(400);
    expect((await request('sales/all?masterFields=bad')).status).toBe(400);
  });

  it('checks access before counts, searching, classification and ordering', async () => {
    const visible = ['tranche_receipts'];
    const hidden = ['supplier_bills', 'supplier_credits', 'supplier_payments'];

    expect((await request('sales/all', [])).status).toBe(403);
    expect(await read('sales/all', visible)).toMatchObject({ count: 1, kinds: ['SR'] });
    expect((await request('sales/all/fields', visible)).status).toBe(403);
    expect((await request('sales/all/fields', ['customers'])).status).toBe(403);
    expect(await (await request('sales/all/fields', [...visible, 'customers'])).json()).toEqual([['City', 'North'], ['Retail'], [], []]);
    expect((await request('sales/all?partyIds=' + customerId, visible)).status).toBe(403);
    expect((await read('sales/all?q=92112', visible)).count).toBe(0);
    expect((await request('sales/all?kind=SI', visible)).status).toBe(400);
    expect((await read('purchases/all', ['supplier_credits'])).kinds).toEqual(['VC']);
    expect((await read('purchases/all', hidden, true)).rows.every(row => row.totalMinor === null && row.remainingMinor === null)).toBe(true);
    expect((await request('purchases/all?sortBy=total', hidden, true)).status).toBe(403);
    expect((await request('purchases/all?minBalance=0', hidden, true)).status).toBe(403);
    expect((await request('purchases/all?minAmount=&maxAmount=500', hidden, true)).status).toBe(400);
    expect((await request('purchases/all?minAmount=abc', hidden, true)).status).toBe(400);
  });

  it('keeps an untraced legacy credit separate from a known zero balance', async () => {
    await withTenantTx(db, organizationId, async tx => {
      await tx.insert(salesInvoices).values({
        organizationId, customerId, invoiceNumber: 'SC-04', docType: 'SC', invoiceDate: date, dueDate: date,
        status: 'paid', reference: 'SI-01', totalMinor: 1050n, subtotalMinor: 1050n, balanceDueMinor: 0n,
      });
    });

    expect((await read('sales/all?q=SC-04')).rows[0]).toMatchObject({ remainingMinor: null, totalMinor: '1050' });
    expect((await read('sales/all?q=SC-04&minBalance=0')).count).toBe(0);
  });

  it('breaks date and creation ties like the Sales Invoices register across page boundaries', async () => {
    const ids = [crypto.randomUUID(), crypto.randomUUID()].sort().reverse();

    await withTenantTx(db, organizationId, async tx => {
      await tx.insert(salesInvoices).values(ids.map((id, index) => ({
        organizationId, customerId, invoiceNumber: 'TIE-' + index, invoiceDate: date, dueDate: date,
        id, totalMinor: 100n, subtotalMinor: 100n, balanceDueMinor: 100n,
      })));
    });

    const path = 'sales/all?kind=SI&q=TIE-&limit=1';

    expect((await read(path)).rows[0]?.id).toBe(ids[0]);
    expect((await read(path + '&offset=1')).rows[0]?.id).toBe(ids[1]);
  });
});
