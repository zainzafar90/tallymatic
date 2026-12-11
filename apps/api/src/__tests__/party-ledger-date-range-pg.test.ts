import { describe, expect, it } from 'vitest';
import { createDb } from '@tezaccount/db';
import { createApp } from '../app.js';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tezaccount_admin@127.0.0.1:5435/tezaccount';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tezaccount_app:tezaccount_app_dev@127.0.0.1:5435/tezaccount';

interface TimelineDto {
  fromDate: string | null;
  toDate: string | null;
  limit: number | null;
  totalCount: number;
  hasMore: boolean;
  broughtForward: number;
  broughtForwardMinor: string;
  closingBalance: number;
  rows: Array<{ date: string; docType: string; voucherNo: string; balance: number; balanceMinor: string }>;
}

interface StatementDto {
  fromDate: string | null;
  toDate: string | null;
  broughtForward: number;
  totalDebit: number;
  totalCredit: number;
  closingBalance: number;
  rows: Array<{ date: string; docType: string; voucherNo: string; balance: number }>;
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Party ledger SQL date-range pushdown & brought forward', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('filters customer timeline and customer/supplier statements in SQL with exact broughtForward', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const { org } = await bootstrapTenantOrg(adminDb, { name: `LedgerRange ${suffix}`, slug: `lr-${suffix}` });
    const ownerId = await ensureOrgOwnerUser(adminDb, org.id, `lr-${suffix}@tezaccount.pk`);
    const app = createApp({
      db: appDb,
      adminDb,
      resolveSession: async () => ({
        organizationId: org.id,
        actorId: ownerId,
        actorRole: 'owner',
        canOverrideWarranty: true,
        isOrgAdmin: true,
      }),
    });
    const send = (method: 'GET' | 'POST', path: string, body?: unknown, key?: string) => {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };

      if (key) {
        headers['Idempotency-Key'] = key;
      }

      return app.request(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    };
    const json = async <T>(res: Response): Promise<T> => {
      expect(res.status, await res.clone().text()).toBeLessThan(300);

      return (await res.json()) as T;
    };

    expect((await send('POST', '/api/masters/business-units', { code: 'GEN', name: 'General', priorityRank: 1 })).status).toBe(201);
    const sup = await json<{ supplier: { id: string } }>(await send('POST', '/api/masters/suppliers', { businessName: 'Range Parts Co', termDays: 15 }));
    const cust = await json<{ customer: { id: string } }>(await send('POST', '/api/masters/customers', { businessName: 'Range Retail', termDays: 15 }));
    const prod = await json<{ product: { id: string } }>(await send('POST', '/api/masters/products', { code: `LR-${suffix.slice(-4)}`, name: 'Battery', purchaseCostMajor: '400', salePriceMajor: '1000' }));

    await json(await send('POST', '/api/accounting/journals', {
      entryDate: '2026-01-01',
      memo: 'Seed opening cash',
      lines: [
        { accountCode: NOMINAL_CODES.CASH_ON_HAND, debitMajor: '50000', creditMajor: '0' },
        { accountCode: NOMINAL_CODES.OWNER_CAPITAL, debitMajor: '0', creditMajor: '50000' },
      ],
    }, `lr-open-${suffix}`));

    /* Prior month (Nov): bill 4000 (qty 10 @ 400), invoice 3000 (qty 3 @ 1000) */
    await json(await send('POST', '/api/purchases/bills', {
      supplierId: sup.supplier.id,
      billDate: '2026-11-15',
      lines: [{ productId: prod.product.id, qty: 10, unitCostMajor: '400', taxRatePct: 0 }],
    }, `lr-vi1-${suffix}`));
    await json(await send('POST', '/api/sales/invoices', {
      customerId: cust.customer.id,
      invoiceDate: '2026-11-20',
      lines: [{ productId: prod.product.id, qty: 3, unitPriceMajor: '1000', taxRatePct: 0 }],
    }, `lr-si1-${suffix}`));

    /* Current month (Dec): receipt 1200, invoice 2000; supplier payment 1500 */
    await json(await send('POST', '/api/sales/tranches', {
      customerId: cust.customer.id,
      paymentDate: '2026-12-03',
      amountMajor: '1200',
      paymentMode: 'cash',
      bankAccountCode: NOMINAL_CODES.CASH_ON_HAND,
      allocationMode: 'pro_rata',
    }, `lr-sr1-${suffix}`));
    await json(await send('POST', '/api/sales/invoices', {
      customerId: cust.customer.id,
      invoiceDate: '2026-12-08',
      lines: [{ productId: prod.product.id, qty: 2, unitPriceMajor: '1000', taxRatePct: 0 }],
    }, `lr-si2-${suffix}`));
    await json(await send('POST', '/api/purchases/payments', {
      supplierId: sup.supplier.id,
      paymentDate: '2026-12-05',
      amountMajor: '1500',
      paymentMode: 'cash',
      bankAccountCode: NOMINAL_CODES.CASH_ON_HAND,
    }, `lr-vp1-${suffix}`));

    /* Dec customer timeline returns only Dec rows with Nov balance as broughtForward */
    const decTimeline = await json<TimelineDto>(
      await send('GET', `/api/khata/customers/${cust.customer.id}/timeline?fromDate=2026-12-01&toDate=2026-12-31`)
    );

    expect(decTimeline.fromDate).toBe('2026-12-01');
    expect(decTimeline.toDate).toBe('2026-12-31');
    expect(decTimeline.broughtForward).toBe(3000);
    expect(decTimeline.broughtForwardMinor).toBe('300000');
    expect(decTimeline.closingBalance).toBe(3800);
    expect(decTimeline.rows.map((r) => [r.date, r.docType, r.balance])).toEqual([
      ['2026-12-08', 'SI', 3800],
      ['2026-12-03', 'SR', 1800],
    ]);

    /* Quiet future month preserves broughtForward even with zero rows */
    const janTimeline = await json<TimelineDto>(
      await send('GET', `/api/khata/customers/${cust.customer.id}/timeline?fromDate=2027-01-01&toDate=2027-01-31`)
    );

    expect(janTimeline.broughtForward).toBe(3800);
    expect(janTimeline.closingBalance).toBe(3800);
    expect(janTimeline.rows).toEqual([]);

    /* Customer statement agrees identically with timeline */
    const decCustStmt = await json<StatementDto>(
      await send('GET', `/api/sales/customers/${cust.customer.id}/statement?fromDate=2026-12-01&toDate=2026-12-31`)
    );

    expect(decCustStmt.broughtForward).toBe(3000);
    expect(decCustStmt.totalDebit).toBe(2000);
    expect(decCustStmt.totalCredit).toBe(1200);
    expect(decCustStmt.closingBalance).toBe(3800);
    expect(decCustStmt.rows.map((r) => [r.date, r.docType, r.balance])).toEqual([
      ['2026-12-03', 'SR', 1800],
      ['2026-12-08', 'SI', 3800],
    ]);

    /* Supplier statement in Dec carries Nov 4000 payable as broughtForward */
    const decSupStmt = await json<StatementDto>(
      await send('GET', `/api/purchases/suppliers/${sup.supplier.id}/statement?fromDate=2026-12-01&toDate=2026-12-31`)
    );

    expect(decSupStmt.broughtForward).toBe(4000);
    expect(decSupStmt.totalDebit).toBe(1500);
    expect(decSupStmt.totalCredit).toBe(0);
    expect(decSupStmt.closingBalance).toBe(2500);
    expect(decSupStmt.rows.map((r) => [r.date, r.docType, r.balance])).toEqual([['2026-12-05', 'VP', 2500]]);

    /* Latest-N SQL window returns only newest N rows with exact prior broughtForward */
    const latestTwo = await json<TimelineDto>(
      await send('GET', `/api/khata/customers/${cust.customer.id}/timeline?limit=2`)
    );

    expect(latestTwo.limit).toBe(2);
    expect(latestTwo.totalCount).toBe(3);
    expect(latestTwo.hasMore).toBe(true);
    expect(latestTwo.broughtForward).toBe(3000);
    expect(latestTwo.broughtForwardMinor).toBe('300000');
    expect(latestTwo.closingBalance).toBe(3800);
    expect(latestTwo.rows.map((r) => [r.date, r.docType, r.balance])).toEqual([
      ['2026-12-08', 'SI', 3800],
      ['2026-12-03', 'SR', 1800],
    ]);

    /* Slim overview skips unselected customer invoices while customer detail hydrates 1 party */
    const slimOverview = await json<{
      customers: Array<{ id: string; openReceivable: number; openByUnit: Array<{ remaining: number }>; invoices: unknown[] }>;
    }>(await send('GET', '/api/khata/overview?limit=50&slim=1'));
    const slimCust = slimOverview.customers.find((c) => c.id === cust.customer.id);

    expect(slimCust?.openReceivable).toBe(3800);
    expect(slimCust?.openByUnit.reduce((sum, u) => sum + u.remaining, 0)).toBe(3800);
    expect(slimCust?.invoices).toEqual([]);

    const detailRes = await json<{ customer: { id: string; openReceivable: number; invoices: unknown[]; receipts: unknown[] } }>(
      await send('GET', `/api/khata/customers/${cust.customer.id}`)
    );

    expect(detailRes.customer.openReceivable).toBe(3800);
    expect(detailRes.customer.invoices).toHaveLength(2);
    expect(detailRes.customer.receipts).toHaveLength(1);

    /* Invalid date & limit params rejected with 400 */
    expect((await send('GET', `/api/khata/customers/${cust.customer.id}/timeline?fromDate=not-a-date`)).status).toBe(400);
    expect((await send('GET', `/api/khata/customers/${cust.customer.id}/timeline?fromDate=2026-12-31&toDate=2026-12-01`)).status).toBe(400);
    expect((await send('GET', `/api/khata/customers/${cust.customer.id}/timeline?limit=0`)).status).toBe(400);
    expect((await send('GET', `/api/khata/customers/${cust.customer.id}/timeline?limit=abc`)).status).toBe(400);
    expect((await send('GET', '/api/khata/customers/not-a-uuid')).status).toBe(400);
  });
});
