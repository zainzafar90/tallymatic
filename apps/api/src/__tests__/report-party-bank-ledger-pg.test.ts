import { describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { accounts, createDb } from '@tallymatic/db';
import { createApp } from '../app.js';
import { todayIsoDate } from '../infra/tenant-context.js';
import { getBankAccountLedger } from '../modules/banking/bank-activity.query.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tallymatic_admin@127.0.0.1:5435/tallymatic';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tallymatic_app:tallymatic_app_dev@127.0.0.1:5435/tallymatic';

type TestApp = ReturnType<typeof createApp>;
type ReportRows = { report: { rows: Array<{ party: string }> } };

function post(app: TestApp, path: string, body: unknown, idem: string) {
  return app.request(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idem },
    body: JSON.stringify(body),
  });
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Report party filter and truncated bank ledger opening', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('filters Aged Debtors by party, rejects unsupported engines, and carries opening over truncation', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const { org } = await bootstrapTenantOrg(adminDb, { name: `Party Ledger Shop ${suffix}`, slug: `pl-${suffix}` });
    const ownerId = await ensureOrgOwnerUser(adminDb, org.id, `pl-owner-${suffix}@tallymatic.pk`);
    const app = createApp({
      db: appDb,
      adminDb,
      resolveSession: async () => ({
        organizationId: org.id, actorId: ownerId, actorRole: 'owner', canOverrideWarranty: true, isOrgAdmin: true,
      }),
    });

    await post(app, '/api/masters/business-units', { code: 'GEN', name: 'General', priorityRank: 1 }, `bu-${suffix}`);

    const makeCustomer = async (name: string) => {
      const res = await post(app, '/api/masters/customers', { businessName: name, termDays: 15 }, `c-${name}-${suffix}`);

      return ((await res.json()) as { customer: { id: string } }).customer.id;
    };
    const custA = await makeCustomer('Party Alpha');
    const custB = await makeCustomer('Party Beta');
    const prodRes = await post(app, '/api/masters/products', {
      code: `PL-${suffix.slice(-4)}`, name: 'Cell', purchaseCostMajor: '100', salePriceMajor: '1000',
    }, `p-${suffix}`);
    const prod = (await prodRes.json()) as { product: { id: string } };

    await post(app, '/api/inventory/adjustments', {
      direction: 'in', date: today, productId: prod.product.id, qty: 50, unitCostMajor: '100', lotCode: 'LOT-PL',
    }, `adj-${suffix}`);

    const invoiceIds: string[] = [];

    for (const customerId of [custA, custB]) {
      const res = await post(app, '/api/sales/invoices', {
        customerId, invoiceDate: today, lines: [{ productId: prod.product.id, qty: 4, taxRatePct: 0 }],
      }, `si-${customerId}`);

      expect(res.status, await res.clone().text()).toBe(201);
      invoiceIds.push(((await res.json()) as { invoiceId: string }).invoiceId);
    }

    const run = (body: Record<string, unknown>) =>
      post(app, '/api/reports/run', { basis: 'accrual', ...body }, `run-${Math.random()}`);
    const all = (await (await run({ engineId: 'receivables_aging' })).json()) as ReportRows;
    const one = (await (await run({ engineId: 'receivables_aging', partyId: custA })).json()) as ReportRows;

    expect(all.report.rows.length).toBe(2);
    expect(one.report.rows.map((r) => r.party)).toEqual(['Party Alpha']);
    expect((await run({ engineId: 'financial_statements', partyId: custA })).status).toBe(400);

    for (const [index, amount] of ['500', '700', '900'].entries()) {
      const res = await post(app, '/api/sales/tranches', {
        customerId: custA, paymentDate: today, amountMajor: amount, paymentMode: 'cash', bankAccountCode: '230901',
        allocationMode: 'pro_rata', invoiceAllocations: [{ invoiceId: invoiceIds[0], amountMajor: amount }],
      }, `rec-${index}-${suffix}`);

      expect(res.status, await res.clone().text()).toBe(201);
    }

    const [cash] = await adminDb
      .select()
      .from(accounts)
      .where(and(eq(accounts.organizationId, org.id), eq(accounts.code, '230901')));
    const ledger = await getBankAccountLedger(appDb, { organizationId: org.id, bankAccountId: cash?.id ?? '', maxVisible: 2 });
    const moneyIn = ledger.rows.reduce((acc, r) => acc + Math.round(r.moneyIn * 100), 0);
    const moneyOut = ledger.rows.reduce((acc, r) => acc + Math.round(r.moneyOut * 100), 0);

    expect(ledger.truncated).toBe(true);
    expect(ledger.totalRows).toBe(3);
    expect(ledger.rows.length).toBe(2);
    expect(ledger.openingBalance).toBe(500);
    expect(Math.round(ledger.openingBalance * 100) + moneyIn - moneyOut).toBe(Math.round(ledger.closingBalance * 100));
  });
});
