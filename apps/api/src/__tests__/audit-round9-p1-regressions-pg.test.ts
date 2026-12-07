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

describe.skipIf(!process.env.RUN_PG_TESTS)('Audit Round 9 — FX/Recon/Selector Masking, Voided SI Reversal & Overdraft Error', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('masks FX overview, blocks cost-hidden recon/FX writes, strips bank selector details, and zeroes voided SI revenue', async () => {
    const sfx = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const { org } = await bootstrapTenantOrg(adminDb, { name: `R9 Audit ${sfx}`, slug: `r9-${sfx}` });
    const ownerId = await ensureOrgOwnerUser(adminDb, org.id, `r9-${sfx}@tallymatic.pk`);
    let sess = {
      organizationId: org.id, actorId: ownerId, actorRole: 'owner' as ActorRole,
      canOverrideWarranty: true, isOrgAdmin: true, hideCostAndMargin: false,
      permissions: undefined as Record<string, string[]> | undefined,
    };
    const app = createApp({ db: appDb, adminDb, resolveSession: async () => sess });

    expect((await send(app, 'POST', '/api/accounting/journals', {
      entryDate: today, reference: `CAP-${sfx.slice(-4)}`, memo: 'Opening capital',
      lines: [
        { accountCode: NOMINAL_CODES.CURRENT_BANK, debitMajor: '100000', creditMajor: '0' },
        { accountCode: NOMINAL_CODES.OWNER_CAPITAL, debitMajor: '0', creditMajor: '100000' },
      ],
    }, `cap-${sfx}`)).status).toBe(201);

    const bankAccts = (await (await app.request('/api/banking/accounts')).json()) as {
      accounts: Array<{ id: string; code: string; balance: number }>;
    };
    const bankId = bankAccts.accounts.find((a) => a.code === NOMINAL_CODES.CURRENT_BANK)?.id ?? '';

    expect((await send(app, 'PATCH', `/api/accounting/accounts/${bankId}`, {
      bankName: 'Meezan Bank', bankAccountNo: '0102-99887766', iban: 'PK36MEZN0001029988776601', allowOverdraft: false,
    })).status).toBe(200);

    const bu = ((await (await send(app, 'POST', '/api/masters/business-units', { code: 'UA', name: 'Unit A', priorityRank: 1 })).json()) as { businessUnit: { id: string } }).businessUnit.id;
    const cust = ((await (await send(app, 'POST', '/api/masters/customers', { businessName: 'R9 Cust', termDays: 0 })).json()) as { customer: { id: string } }).customer.id;
    const sup = ((await (await send(app, 'POST', '/api/masters/suppliers', { businessName: 'R9 Sup', termDays: 0 })).json()) as { supplier: { id: string } }).supplier.id;
    const prod = ((await (await send(app, 'POST', '/api/masters/products', {
      code: `P-${sfx.slice(-4)}`, name: 'Stock SKU', defaultBusinessUnitId: bu, purchaseCostMajor: '500', salePriceMajor: '1500',
    })).json()) as { product: { id: string } }).product.id;

    const vi = ((await (await send(app, 'POST', '/api/purchases/bills', {
      supplierId: sup, billDate: today, lines: [{ productId: prod, qty: 10, unitCostMajor: '500', taxRatePct: 0 }],
    }, `vi-${sfx}`)).json()) as { bill: { id: string } }).bill.id;

    /* Seed SR and VP */
    expect((await send(app, 'POST', '/api/sales/tranches', {
      customerId: cust, paymentDate: today, amountMajor: '15000', holdAsAdvance: true,
      paymentMode: 'bank_transfer', bankAccountCode: NOMINAL_CODES.CURRENT_BANK, allocationMode: 'pro_rata',
    }, `sr-${sfx}`)).status).toBe(201);
    expect((await send(app, 'POST', '/api/purchases/payments', {
      supplierId: sup, billId: vi, paymentDate: today, amountMajor: '4000',
      paymentMode: 'bank_transfer', bankAccountCode: NOMINAL_CODES.CURRENT_BANK, allocationMode: 'pro_rata',
    }, `vp-${sfx}`)).status).toBe(201);

    /* Post and void a stock SI (1,500) */
    const si = ((await (await send(app, 'POST', '/api/sales/invoices', {
      customerId: cust, invoiceDate: today, lines: [{ productId: prod, qty: 1, taxRatePct: 0 }],
    }, `si-${sfx}`)).json()) as { invoiceId: string }).invoiceId;

    expect((await send(app, 'POST', `/api/sales/invoices/${si}/void`, { voidDate: today, reason: 'Cancel test' }, `vsi-${sfx}`)).status).toBe(200);

    /* 1. Missing FX and bank permissions */
    sess = {
      organizationId: org.id, actorId: ownerId, actorRole: 'clerk', canOverrideWarranty: false,
      isOrgAdmin: false, hideCostAndMargin: false,
      permissions: { sales_invoices: ['view'], cost_visibility: ['view'] },
    };
    expect((await app.request('/api/fx/overview')).status).toBe(403);

    const selRes = (await (await app.request('/api/banking/accounts')).json()) as {
      accounts: Array<{ id: string; balance: number; balanceMinor: string; bankName: string | null; bankAccountNo: string | null; iban: string | null }>;
    };
    const selBank = selRes.accounts.find((a) => a.id === bankId);

    expect(selBank?.balance).toBe(0);
    expect(selBank?.balanceMinor).toBe('0');
    expect(selBank?.bankName).toBeNull();
    expect(selBank?.bankAccountNo).toBeNull();
    expect(selBank?.iban).toBeNull();

    /* 2. Cost-hidden manager restrictions */
    sess = {
      organizationId: org.id, actorId: ownerId, actorRole: 'manager', canOverrideWarranty: false,
      isOrgAdmin: false, hideCostAndMargin: true,
      permissions: {
        currencies_fx: ['view'], fx_revaluation: ['view', 'add'],
        bank_accounts: ['view'], bank_reconciliation: ['view', 'add'], expense_vouchers: ['add'],
      },
    };

    const fxMask = (await (await app.request('/api/fx/overview')).json()) as {
      monetaryAccounts: Array<{ id: string; baseBalance: number }>;
      revaluations: unknown[];
    };

    expect(fxMask.monetaryAccounts.find((a) => a.id === bankId)?.baseBalance).toBe(115000);
    expect(fxMask.revaluations).toHaveLength(0);

    expect((await send(app, 'POST', '/api/banking/reconciliations', {
      bankAccountId: bankId, statementDate: today, statementBalanceMajor: '0', reconciledLineIds: [],
    }, `rec-${sfx}`)).status).toBe(403);
    expect((await send(app, 'POST', '/api/fx/revalue', {
      accountCode: NOMINAL_CODES.CURRENT_BANK, currencyCode: 'USD', revaluationDate: today, closingRate: 280,
    }, `fxr-${sfx}`)).status).toBe(403);

    /* 3. Voided stock SI zeroes revenue */
    const dashMask = (await (await app.request('/api/dashboard/overview?role=executive')).json()) as {
      kpis: { revenue: number; netDebtorsGl: number };
    };
    const coaMask = (await (await app.request('/api/accounting/accounts')).json()) as {
      accounts: Array<{ code: string; balance: number }>;
    };

    expect(dashMask.kpis.revenue).toBe(0);
    expect(dashMask.kpis.netDebtorsGl).toBe(-15000);
    expect(coaMask.accounts.find((a) => a.code === NOMINAL_CODES.SALES_INCOME)?.balance).toBe(0);
    expect(coaMask.accounts.find((a) => a.code === NOMINAL_CODES.DEBTORS)?.balance).toBe(-15000);

    /* 4. Overdraft error omits real available balance */
    const ovErr = await send(app, 'POST', '/api/banking/vouchers', {
      docType: 'EP', voucherDate: today, bankAccountCode: NOMINAL_CODES.CURRENT_BANK,
      offsetAccountCode: NOMINAL_CODES.OFFICE_MAINTENANCE, amountMajor: '999999', memo: 'Probe balance',
    }, `ep-${sfx}`);

    expect(ovErr.status).toBe(400);
    const errText = await ovErr.text();

    expect(errText).toContain('INSUFFICIENT_CASH_BALANCE');
    expect(errText).not.toContain('111,000');
    expect(errText).not.toContain('available');
  });
});
