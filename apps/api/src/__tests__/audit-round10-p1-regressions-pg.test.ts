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

describe.skipIf(!process.env.RUN_PG_TESTS)('Audit Round 10 — Bank Confidentiality Across COA/Reports & Inline Receipt/Payment Permissions', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('seals bank details across COA/statements/journals/dashboard/FX/reports and gates inline receipt/payment', async () => {
    const sfx = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const { org } = await bootstrapTenantOrg(adminDb, { name: `R10 Audit ${sfx}`, slug: `r10-${sfx}` });
    const ownerId = await ensureOrgOwnerUser(adminDb, org.id, `r10-${sfx}@tallymatic.pk`);
    let sess = {
      organizationId: org.id, actorId: ownerId, actorRole: 'owner' as ActorRole,
      canOverrideWarranty: true, isOrgAdmin: true, hideCostAndMargin: false,
      permissions: undefined as Record<string, string[]> | undefined,
    };
    const app = createApp({ db: appDb, adminDb, resolveSession: async () => sess });

    expect((await send(app, 'POST', '/api/accounting/journals', {
      entryDate: today, reference: `CAP-${sfx.slice(-4)}`, memo: 'Opening bank',
      lines: [
        { accountCode: NOMINAL_CODES.CURRENT_BANK, debitMajor: '100000', creditMajor: '0' },
        { accountCode: NOMINAL_CODES.OWNER_CAPITAL, debitMajor: '0', creditMajor: '100000' },
      ],
    }, `cap-${sfx}`)).status).toBe(201);

    const bankAccts = (await (await app.request('/api/banking/accounts')).json()) as {
      accounts: Array<{ id: string; code: string }>;
    };
    const bankId = bankAccts.accounts.find((a) => a.code === NOMINAL_CODES.CURRENT_BANK)?.id ?? '';

    expect((await send(app, 'PATCH', `/api/accounting/accounts/${bankId}`, {
      bankName: 'HBL', bankAccountNo: '0042-77665544', iban: 'PK99HABB0000427766554401',
    })).status).toBe(200);

    const bu = ((await (await send(app, 'POST', '/api/masters/business-units', { code: 'UA', name: 'Unit A', priorityRank: 1 })).json()) as { businessUnit: { id: string } }).businessUnit.id;
    const cust = ((await (await send(app, 'POST', '/api/masters/customers', { businessName: 'R10 Cust', termDays: 0 })).json()) as { customer: { id: string } }).customer.id;
    const sup = ((await (await send(app, 'POST', '/api/masters/suppliers', { businessName: 'R10 Sup', termDays: 0 })).json()) as { supplier: { id: string } }).supplier.id;
    const prod = ((await (await send(app, 'POST', '/api/masters/products', {
      code: `P-${sfx.slice(-4)}`, name: 'Test Item', defaultBusinessUnitId: bu, purchaseCostMajor: '100', salePriceMajor: '500',
    })).json()) as { product: { id: string } }).product.id;

    expect((await send(app, 'POST', '/api/inventory/adjustments', {
      direction: 'in', date: today, productId: prod, qty: 20, unitCostMajor: '100',
    }, `adj-${sfx}`)).status).toBe(201);

    /* 1. Cost-only member cannot read banks */
    sess = {
      organizationId: org.id, actorId: ownerId, actorRole: 'clerk', canOverrideWarranty: false,
      isOrgAdmin: false, hideCostAndMargin: false,
      permissions: { cost_visibility: ['view'] },
    };

    const coaRes = (await (await app.request('/api/accounting/accounts')).json()) as {
      accounts: Array<{ id: string; balance: number; balanceMinor: string; lineCount: number; bankName: string | null; bankAccountNo: string | null; iban: string | null }>;
    };
    const coaBank = coaRes.accounts.find((a) => a.id === bankId);

    expect(coaBank?.balance).toBe(0);
    expect(coaBank?.balanceMinor).toBe('0');
    expect(coaBank?.lineCount).toBe(0);
    expect(coaBank?.bankName).toBeNull();
    expect(coaBank?.bankAccountNo).toBeNull();
    expect(coaBank?.iban).toBeNull();

    const stmtRes = (await (await app.request('/api/accounting/statements')).json()) as {
      trialBalance: { rows: Array<{ accountCode: string }> };
      nominalRows: Array<{ accountCode: string }>;
    };

    expect(stmtRes.trialBalance.rows.some((r) => r.accountCode === NOMINAL_CODES.CURRENT_BANK)).toBe(false);
    expect(stmtRes.nominalRows.some((r) => r.accountCode === NOMINAL_CODES.CURRENT_BANK)).toBe(false);

    const jrnList = (await (await app.request('/api/accounting/journals')).json()) as {
      journals: Array<{ id: string; reference: string; totalDebit: number }>;
    };
    const capJrn = jrnList.journals.find((j) => j.reference === `CAP-${sfx.slice(-4)}`);

    expect(capJrn?.totalDebit).toBe(0);

    const jrnDetail = (await (await app.request(`/api/accounting/journals/${capJrn?.id}`)).json()) as {
      lines: Array<{ accountCode: string }>;
    };

    expect(jrnDetail.lines.some((l) => l.accountCode === NOMINAL_CODES.CURRENT_BANK)).toBe(false);

    const dashRes = (await (await app.request('/api/dashboard/overview?role=executive')).json()) as {
      kpis: { cashAndBank: number };
      bankBalances: unknown[];
      cashFlowSeries: unknown[];
    };

    expect(dashRes.kpis.cashAndBank).toBe(0);
    expect(dashRes.bankBalances).toHaveLength(0);
    expect(dashRes.cashFlowSeries).toHaveLength(0);

    expect((await send(app, 'POST', '/api/reports/run', { engineId: 'cash_bank_reconciliation', presetName: 'Bank Balances' })).status).toBe(403);
    expect((await send(app, 'POST', '/api/reports/export', { engineId: 'cash_bank_reconciliation', presetName: 'Bank Balances', format: 'csv' })).status).toBe(403);
    expect((await send(app, 'POST', '/api/reports/run', { engineId: 'financial_statements', presetName: 'Trial Balance' })).status).toBe(403);
    expect((await send(app, 'POST', '/api/reports/run', { engineId: 'ledger_activity', presetName: 'Nominal Activities' })).status).toBe(403);

    /* 2. Inline receipt requires tranche_receipts:add */
    sess = {
      organizationId: org.id, actorId: ownerId, actorRole: 'clerk', canOverrideWarranty: false,
      isOrgAdmin: false, hideCostAndMargin: true,
      permissions: { sales_invoices: ['add'] },
    };

    expect((await send(app, 'POST', '/api/sales/invoices', {
      customerId: cust, invoiceDate: today, lines: [{ productId: prod, qty: 1, taxRatePct: 0 }],
      inlineReceipt: { amountMajor: '10000', paymentMode: 'bank_transfer', bankAccountCode: NOMINAL_CODES.CURRENT_BANK },
    }, `si-inl-${sfx}`)).status).toBe(403);

    expect((await send(app, 'POST', '/api/sales/invoices/batch', {
      invoices: [{
        customerId: cust, invoiceDate: today, lines: [{ productId: prod, qty: 1, taxRatePct: 0 }],
        inlineReceipt: { amountMajor: '10000', paymentMode: 'bank_transfer', bankAccountCode: NOMINAL_CODES.CURRENT_BANK },
      }],
    }, `sib-inl-${sfx}`)).status).toBe(403);

    expect((await send(app, 'POST', '/api/sales/invoices', {
      customerId: cust, invoiceDate: today, lines: [{ productId: prod, qty: 1, taxRatePct: 0 }],
    }, `si-ok-${sfx}`)).status).toBe(201);

    /* 3. Inline payment requires supplier_payments:add */
    sess = {
      organizationId: org.id, actorId: ownerId, actorRole: 'clerk', canOverrideWarranty: false,
      isOrgAdmin: false, hideCostAndMargin: false,
      permissions: { supplier_bills: ['add'], cost_visibility: ['view'] },
    };

    expect((await send(app, 'POST', '/api/purchases/bills', {
      supplierId: sup, billDate: today, lines: [{ productId: prod, qty: 1, unitCostMajor: '100', taxRatePct: 0 }],
      inlinePayment: { amountMajor: '100', paymentMode: 'bank_transfer', bankAccountCode: NOMINAL_CODES.CURRENT_BANK },
    }, `vi-inl-${sfx}`)).status).toBe(403);

    expect((await send(app, 'POST', '/api/purchases/bills', {
      supplierId: sup, billDate: today, lines: [{ productId: prod, qty: 1, unitCostMajor: '100', taxRatePct: 0 }],
    }, `vi-ok-${sfx}`)).status).toBe(201);
  });
});
