import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import {
  createDb,
  customers,
  products,
  suppliers,
  withTenantTx,
} from '@tezaccount/db';
import { createApp } from '../app.js';
import { todayIsoDate } from '../infra/tenant-context.js';
import { ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';
import { ensureDemoShopSeeded } from '../modules/tenant/seed-demo-shop.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tezaccount_admin@127.0.0.1:5435/tezaccount';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tezaccount_app:tezaccount_app_dev@127.0.0.1:5435/tezaccount';

describe.skipIf(!process.env.RUN_PG_TESTS)('Dashboard & Report Engines', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('closes Blockers #6-#8: VI slice isolation, signed SC tax/register/crosstab, cash basis & BS', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const { orgId } = await ensureDemoShopSeeded(adminDb, appDb, `w4-hr-${suffix}`);
    const ownerId = await ensureOrgOwnerUser(adminDb, orgId, `w4-hr-${suffix}@tezaccount.pk`);
    const app = createApp({
      db: appDb,
      adminDb,
      resolveSession: async () => ({
        organizationId: orgId, actorId: ownerId, actorRole: 'owner', canOverrideWarranty: true, isOrgAdmin: true,
      }),
    });
    const [[cust], [supp], [prod]] = await Promise.all([
      withTenantTx(appDb, orgId, (tx) => tx.select().from(customers).limit(1)),
      withTenantTx(appDb, orgId, (tx) => tx.select().from(suppliers).limit(1)),
      withTenantTx(appDb, orgId, (tx) => tx.select().from(products).where(eq(products.productType, 'stock')).limit(1)),
    ]);

    /* Blocker #6: posting a Supplier Bill (VI) must NOT increase Dashboard AR unitSummary */
    const dashBefore = (await (await app.request('/api/dashboard/overview')).json()) as {
      unitSummary: Array<{ arOutstanding: number }>;
    };
    const arBefore = dashBefore.unitSummary.reduce((a, u) => a + u.arOutstanding, 0);
    const billRes = await app.request('/api/purchases/bills', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        supplierId: supp?.id, billDate: today, dueDate: today,
        lines: [{ productId: prod?.id, qty: 2, unitCostMajor: 500, taxRatePct: 18 }],
      }),
    });

    expect(billRes.status).toBe(201);
    const dashAfter = (await (await app.request('/api/dashboard/overview')).json()) as {
      unitSummary: Array<{ arOutstanding: number }>;
    };
    const arAfter = dashAfter.unitSummary.reduce((a, u) => a + u.arOutstanding, 0);

    expect(arAfter).toBe(arBefore);

    /* Blocker #7: SC subtracts from tax_compliance & analytical_crosstab bank/nominal work */
    const taxBefore = (await (
      await app.request('/api/reports/run', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ engineId: 'tax_compliance', fromDate: today, toDate: today }),
      })
    ).json()) as { report: { totals: { outputGst: number } } };
    const siRes = await app.request('/api/sales/invoices', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customerId: cust?.id, invoiceDate: today, dueDate: today,
        lines: [{ productId: prod?.id, qty: 2, unitPriceMajor: 1000, taxRatePct: 18 }],
      }),
    });
    const siJson = (await siRes.json()) as { invoiceId: string };
    const scRes = await app.request('/api/sales/credits', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        invoiceId: siJson.invoiceId, creditDate: today, restockType: 'good_stock',
        lines: [{ productId: prod?.id, qty: 2 }],
      }),
    });

    expect(scRes.status).toBe(201);
    const taxAfter = (await (
      await app.request('/api/reports/run', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ engineId: 'tax_compliance', fromDate: today, toDate: today }),
      })
    ).json()) as { report: { totals: { outputGst: number } } };

    expect(Math.abs(taxAfter.report.totals.outputGst - taxBefore.report.totals.outputGst)).toBeLessThan(0.01);

    /* Blocker #7 & #8: bank/nominal crosstab + cash basis + Balance Sheet cumulative */
    const [bankPivot, nominalPivot, cashLedger, bsReport] = await Promise.all([
      app.request('/api/reports/run', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ engineId: 'analytical_crosstab', dataset: 'bank', year: Number(today.slice(0, 4)) }),
      }),
      app.request('/api/reports/run', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ engineId: 'analytical_crosstab', dataset: 'nominal', year: Number(today.slice(0, 4)) }),
      }),
      app.request('/api/reports/run', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ engineId: 'ledger_activity', basis: 'cash', fromDate: today, toDate: today }),
      }),
      app.request('/api/reports/run', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ engineId: 'financial_statements', presetName: 'Balance Sheet', fromDate: today, toDate: today }),
      }),
    ]);

    expect(bankPivot.status).toBe(200);
    expect(nominalPivot.status).toBe(200);
    expect(cashLedger.status).toBe(200);
    expect(bsReport.status).toBe(200);
    const bsJson = (await bsReport.json()) as {
      report: { totals: { assets: number; liabilitiesAndEquity: number; balanced: string } };
    };

    expect(bsJson.report.totals.balanced).toBe('Yes');
    const pivotJson = (await bankPivot.json()) as { report: { title: string; titleParams?: { year: string; dataset: string } } };

    expect(pivotJson.report.titleParams?.dataset).toBe('bank');
    expect(pivotJson.report.title).toContain('Analytical 12-Month Pivot');
    expect(Math.abs(bsJson.report.totals.assets - bsJson.report.totals.liabilitiesAndEquity)).toBeLessThan(0.01);
  });
});
