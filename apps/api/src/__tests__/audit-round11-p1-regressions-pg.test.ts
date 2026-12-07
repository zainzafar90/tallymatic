import { describe, expect, it } from 'vitest';
import { createDb } from '@tallymatic/db';
import { createApp } from '../app.js';
import { todayIsoDate, type ActorRole } from '../infra/tenant-context.js';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tallymatic_admin@127.0.0.1:5435/tallymatic';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tallymatic_app:tallymatic_app_dev@127.0.0.1:5435/tallymatic';

function send(app: ReturnType<typeof createApp>, method: 'POST' | 'PATCH', path: string, body?: unknown, idem?: string) {
  const headers: Record<string, string> = {};

  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  if (idem) {
    headers['Idempotency-Key'] = idem;
  }

  return app.request(path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Audit Round 11 — Nominal Bank Leak, FX History & Per-Unit Clearing TB', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('seals nominal crosstab, FX bank history/revalue, and balances per-division TBs on credit offset & refund', async () => {
    const sfx = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const year = Number(today.slice(0, 4));
    const { org } = await bootstrapTenantOrg(adminDb, { name: `R11 Audit ${sfx}`, slug: `r11-${sfx}` });
    const ownerId = await ensureOrgOwnerUser(adminDb, org.id, `r11-${sfx}@tallymatic.pk`);
    let sess = {
      organizationId: org.id, actorId: ownerId, actorRole: 'owner' as ActorRole,
      canOverrideWarranty: true, isOrgAdmin: true, hideCostAndMargin: false,
      permissions: undefined as Record<string, string[]> | undefined,
    };
    const app = createApp({ db: appDb, adminDb, resolveSession: async () => sess });

    expect((await send(app, 'POST', '/api/platform/addons', { addonKey: 'addon_analytical', enabled: true })).status).toBe(200);
    expect((await send(app, 'POST', '/api/accounting/journals', {
      entryDate: today, reference: `CAP-${sfx.slice(-4)}`, memo: 'Opening bank',
      lines: [
        { accountCode: NOMINAL_CODES.CURRENT_BANK, debitMajor: '280000', creditMajor: '0' },
        { accountCode: NOMINAL_CODES.OWNER_CAPITAL, debitMajor: '0', creditMajor: '280000' },
      ],
    }, `cap-${sfx}`)).status).toBe(201);

    /* Post FX revaluation on bank account as owner */
    expect((await send(app, 'POST', '/api/fx/revalue', {
      revaluationDate: today, accountCode: NOMINAL_CODES.CURRENT_BANK,
      currencyCode: 'USD', foreignBalanceMajor: '1000', closingRate: 285,
    }, `fxr-${sfx}`)).status).toBe(201);

    /* 1. Nominal crosstab requires GL permission and strips bank accounts */
    sess = {
      organizationId: org.id, actorId: ownerId, actorRole: 'clerk', canOverrideWarranty: false,
      isOrgAdmin: false, hideCostAndMargin: false,
      permissions: { cost_visibility: ['view'] },
    };

    expect((await send(app, 'POST', '/api/reports/run', { engineId: 'analytical_crosstab', dataset: 'nominal', year })).status).toBe(403);
    expect((await send(app, 'POST', '/api/reports/export', { engineId: 'analytical_crosstab', dataset: 'nominal', year, format: 'csv' })).status).toBe(403);

    sess = {
      organizationId: org.id, actorId: ownerId, actorRole: 'manager', canOverrideWarranty: false,
      isOrgAdmin: false, hideCostAndMargin: false,
      permissions: { cost_visibility: ['view'], trial_balance: ['view'] },
    };

    const nomRes = await send(app, 'POST', '/api/reports/run', { engineId: 'analytical_crosstab', dataset: 'nominal', year });

    expect(nomRes.status).toBe(200);
    const nomBody = (await nomRes.json()) as { report: { rows: Array<{ party: string }> } };

    expect(nomBody.report.rows.some((r) => r.party.startsWith(NOMINAL_CODES.OWNER_CAPITAL))).toBe(true);
    expect(nomBody.report.rows.some((r) => r.party.startsWith(NOMINAL_CODES.CURRENT_BANK))).toBe(false);

    /* 2. FX overview omits bank revaluations and blocks bank FX revalue */
    sess = {
      organizationId: org.id, actorId: ownerId, actorRole: 'manager', canOverrideWarranty: false,
      isOrgAdmin: false, hideCostAndMargin: false,
      permissions: { currencies_fx: ['view', 'add'], fx_revaluation: ['view', 'add'], cost_visibility: ['view'] },
    };

    const fxOv = (await (await app.request('/api/fx/overview')).json()) as {
      monetaryAccounts: Array<{ code: string; baseBalance: number }>;
      revaluations: Array<{ accountCode: string }>;
    };

    expect(fxOv.monetaryAccounts.every((m) => m.baseBalance === 0)).toBe(true);
    expect(fxOv.revaluations.some((r) => r.accountCode === NOMINAL_CODES.CURRENT_BANK)).toBe(false);
    expect((await send(app, 'POST', '/api/fx/revalue', {
      revaluationDate: today, accountCode: NOMINAL_CODES.CURRENT_BANK,
      currencyCode: 'USD', foreignBalanceMajor: '1000', closingRate: 290,
    }, `fxr-blk-${sfx}`)).status).toBe(403);

    /* 3. Cross-division SC offset & unit refund keep every unit TB balanced */
    sess = {
      organizationId: org.id, actorId: ownerId, actorRole: 'owner', canOverrideWarranty: true,
      isOrgAdmin: true, hideCostAndMargin: false, permissions: undefined,
    };

    const buA = ((await (await send(app, 'POST', '/api/masters/business-units', { code: 'UA', name: 'Division A', priorityRank: 1 })).json()) as { businessUnit: { id: string } }).businessUnit.id;
    const buB = ((await (await send(app, 'POST', '/api/masters/business-units', { code: 'UB', name: 'Division B', priorityRank: 2 })).json()) as { businessUnit: { id: string } }).businessUnit.id;
    const cust1 = ((await (await send(app, 'POST', '/api/masters/customers', { businessName: 'Cross Buyer', termDays: 0 })).json()) as { customer: { id: string } }).customer.id;
    const cust2 = ((await (await send(app, 'POST', '/api/masters/customers', { businessName: 'Refund Buyer', termDays: 0 })).json()) as { customer: { id: string } }).customer.id;
    const prodA = ((await (await send(app, 'POST', '/api/masters/products', { code: `PA-${sfx.slice(-4)}`, name: 'Item A', defaultBusinessUnitId: buA, purchaseCostMajor: '400', salePriceMajor: '1000' })).json()) as { product: { id: string } }).product.id;
    const prodB = ((await (await send(app, 'POST', '/api/masters/products', { code: `PB-${sfx.slice(-4)}`, name: 'Item B', defaultBusinessUnitId: buB, purchaseCostMajor: '400', salePriceMajor: '1000' })).json()) as { product: { id: string } }).product.id;

    expect((await send(app, 'POST', '/api/inventory/adjustments', { direction: 'in', date: today, productId: prodA, qty: 10, unitCostMajor: '400' }, `adjA-${sfx}`)).status).toBe(201);
    expect((await send(app, 'POST', '/api/inventory/adjustments', { direction: 'in', date: today, productId: prodB, qty: 10, unitCostMajor: '400' }, `adjB-${sfx}`)).status).toBe(201);

    /* Cust 1: Paid SI in Unit A -> SC in Unit A -> Offset against SI in Unit B */
    const siA = ((await (await send(app, 'POST', '/api/sales/invoices', { customerId: cust1, invoiceDate: today, lines: [{ productId: prodA, qty: 1, taxRatePct: 0 }] }, `siA-${sfx}`)).json()) as { invoiceId: string }).invoiceId;

    expect((await send(app, 'POST', '/api/sales/tranches', { customerId: cust1, invoiceId: siA, paymentDate: today, amountMajor: '1000', paymentMode: 'cash', bankAccountCode: NOMINAL_CODES.CASH_ON_HAND, allocationMode: 'pro_rata' }, `srA-${sfx}`)).status).toBe(201);
    const scA = ((await (await send(app, 'POST', '/api/sales/credits', { invoiceId: siA, creditDate: today, restockType: 'good_stock', lines: [{ productId: prodA, qty: 1 }] }, `scA-${sfx}`)).json()) as { credit: { id: string } }).credit.id;
    const siB = ((await (await send(app, 'POST', '/api/sales/invoices', { customerId: cust1, invoiceDate: today, lines: [{ productId: prodB, qty: 1, taxRatePct: 0 }] }, `siB-${sfx}`)).json()) as { invoiceId: string }).invoiceId;

    expect((await send(app, 'POST', `/api/sales/credits/${scA}/offset`, { offsetDate: today, targetInvoiceId: siB, amountMajor: '1000' }, `offAB-${sfx}`)).status).toBe(201);

    /* Cust 2: Paid SI in Unit A -> SC in Unit A -> Refund from shared cashbox */
    const si2 = ((await (await send(app, 'POST', '/api/sales/invoices', { customerId: cust2, invoiceDate: today, lines: [{ productId: prodA, qty: 1, taxRatePct: 0 }] }, `si2-${sfx}`)).json()) as { invoiceId: string }).invoiceId;
    const sr2 = ((await (await send(app, 'POST', '/api/sales/tranches', { customerId: cust2, invoiceId: si2, paymentDate: today, amountMajor: '1000', paymentMode: 'cash', bankAccountCode: NOMINAL_CODES.CASH_ON_HAND, allocationMode: 'pro_rata' }, `sr2-${sfx}`)).json()) as { receiptId: string }).receiptId;

    expect((await send(app, 'POST', '/api/sales/credits', { invoiceId: si2, creditDate: today, restockType: 'good_stock', lines: [{ productId: prodA, qty: 1 }] }, `sc2-${sfx}`)).status).toBe(201);
    expect((await send(app, 'POST', `/api/sales/receipts/${sr2}/refund`, { refundDate: today, amountMajor: '1000', bankAccountCode: NOMINAL_CODES.CASH_ON_HAND, reason: 'Cash return' }, `rsr2-${sfx}`)).status).toBe(201);

    const checkTb = async (query: string) => {
      const res = (await (await app.request(`/api/accounting/statements${query}`)).json()) as {
        trialBalance: { isBalanced: boolean; totalClosingDebit: number; totalClosingCredit: number };
      };

      expect(res.trialBalance.isBalanced).toBe(true);
      expect(res.trialBalance.totalClosingDebit).toBe(res.trialBalance.totalClosingCredit);
    };

    await checkTb('');
    await checkTb(`?businessUnitId=${buA}`);
    await checkTb(`?businessUnitId=${buB}`);
    await checkTb(`?basis=cash&businessUnitId=${buA}`);
    await checkTb(`?basis=cash&businessUnitId=${buB}`);

    /* 4. Cash-basis SC refunds net cleanly */
    const buC = ((await (await send(app, 'POST', '/api/masters/business-units', { code: 'UC', name: 'Division C', priorityRank: 3 })).json()) as { businessUnit: { id: string } }).businessUnit.id;
    const cust3 = ((await (await send(app, 'POST', '/api/masters/customers', { businessName: 'Cash Basis Buyer', termDays: 0 })).json()) as { customer: { id: string } }).customer.id;
    const svc = ((await (await send(app, 'POST', '/api/masters/products', { code: `SV-${sfx.slice(-4)}`, name: 'Repair Service', productType: 'service', defaultBusinessUnitId: buC, purchaseCostMajor: '0', salePriceMajor: '1000' })).json()) as { product: { id: string } }).product.id;
    const janDate = `${year}-01-10`;
    const janRefundDate = `${year}-01-15`;
    const febRefundDate = `${year}-02-10`;
    const siSvc = ((await (await send(app, 'POST', '/api/sales/invoices', { customerId: cust3, invoiceDate: janDate, lines: [{ productId: svc, qty: 1, taxRatePct: 0 }] }, `siS-${sfx}`)).json()) as { invoiceId: string }).invoiceId;
    const srSvc = ((await (await send(app, 'POST', '/api/sales/tranches', { customerId: cust3, invoiceId: siSvc, paymentDate: janDate, amountMajor: '1000', paymentMode: 'cash', bankAccountCode: NOMINAL_CODES.CASH_ON_HAND, allocationMode: 'pro_rata' }, `srS-${sfx}`)).json()) as { receiptId: string }).receiptId;

    expect((await send(app, 'POST', '/api/sales/credits', { invoiceId: siSvc, creditDate: janDate, restockType: 'good_stock', lines: [{ productId: svc, qty: 1 }] }, `scS-${sfx}`)).status).toBe(201);
    expect((await send(app, 'POST', `/api/sales/receipts/${srSvc}/refund`, { refundDate: janRefundDate, amountMajor: '400', bankAccountCode: NOMINAL_CODES.CASH_ON_HAND, reason: 'Partial refund' }, `rsrS1-${sfx}`)).status).toBe(201);
    expect((await send(app, 'POST', `/api/sales/receipts/${srSvc}/refund`, { refundDate: febRefundDate, amountMajor: '600', bankAccountCode: NOMINAL_CODES.CASH_ON_HAND, reason: 'Final refund' }, `rsrS2-${sfx}`)).status).toBe(201);

    const assertCashStmt = async (query: string, expRevenue: number) => {
      const res = (await (await app.request(`/api/accounting/statements${query}`)).json()) as {
        trialBalance: { isBalanced: boolean; rows: Array<{ accountCode: string; netDebit: number; netCredit: number }> };
        profitAndLoss: { revenue: number };
      };
      const ar = res.trialBalance.rows.find((r) => r.accountCode === NOMINAL_CODES.DEBTORS);

      expect(res.trialBalance.isBalanced).toBe(true);
      expect(res.profitAndLoss.revenue).toBe(expRevenue);
      expect((ar?.netDebit ?? 0) - (ar?.netCredit ?? 0)).toBe(0);
    };

    await assertCashStmt(`?basis=cash&businessUnitId=${buC}&fromDate=${year}-01-01&toDate=${year}-01-31`, 600);
    await assertCashStmt(`?basis=cash&businessUnitId=${buC}&fromDate=${year}-02-01&toDate=${year}-02-28`, -600);
    await assertCashStmt(`?basis=cash&businessUnitId=${buC}`, 0);
    await assertCashStmt(`?basis=accrual&businessUnitId=${buC}`, 0);

    /* 5. Cash-basis Balance Sheet uses cumulative scope */
    const bsRes = await send(app, 'POST', '/api/reports/run', {
      engineId: 'financial_statements', presetName: 'Balance Sheet', basis: 'cash',
      businessUnitId: buC, fromDate: `${year}-02-01`, toDate: `${year}-02-28`,
    });

    expect(bsRes.status).toBe(200);
    const bsBody = (await bsRes.json()) as {
      report: { rows: Array<{ code: string; balance: number }>; totals: { assets: number; liabilitiesAndEquity: number; balanced: string } };
    };
    const bsAr = bsBody.report.rows.find((r) => r.code === NOMINAL_CODES.DEBTORS);
    const bsPnl = bsBody.report.rows.find((r) => r.code === 'CY-PNL');

    expect(bsBody.report.totals.balanced).toBe('Yes');
    expect(bsAr?.balance ?? 0).toBe(0);
    expect(bsPnl?.balance ?? 0).toBe(0);
  });
});
