import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createDb } from '@tallymatic/db';
import { createApp } from '../app.js';
import { todayIsoDate, type ActorRole } from '../infra/tenant-context.js';
import { getAccountingStatements } from '../modules/ledger/accounting.query.js';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { createBusinessUnit } from '../modules/masters/business-unit-masters.service.js';
import { createCustomer } from '../modules/masters/customer-masters.service.js';
import { createProduct } from '../modules/masters/product-masters.service.js';
import { createSupplier } from '../modules/masters/supplier-masters.service.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tallymatic_admin@127.0.0.1:5435/tallymatic';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tallymatic_app:tallymatic_app_dev@127.0.0.1:5435/tallymatic';

function postJson(app: ReturnType<typeof createApp>, path: string, body: unknown) {
  return app.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Wave 1 Adversarial Interrogate Regression Proofs', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('closes reversal, bank balance, cash-basis, Khata AP leak, per-unit TB, PO 3-way, and RBAC blockers', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const tenant = await bootstrapTenantOrg(adminDb, { name: `Hardened ${suffix}`, slug: `hrd-${suffix}` });
    const ownerId = await ensureOrgOwnerUser(adminDb, tenant.org.id, `hrd-${suffix}@tallymatic.pk`);
    let currentRole: ActorRole = 'owner';
    const app = createApp({
      db: appDb,
      adminDb,
      resolveSession: async () => ({
        organizationId: tenant.org.id,
        actorId: ownerId,
        actorRole: currentRole,
        canOverrideWarranty: currentRole === 'owner' || currentRole === 'manager',
      }),
    });

    const [{ businessUnit: unitA }, { businessUnit: unitB }, { supplier }, { customer }] = await Promise.all([
      createBusinessUnit(appDb, { organizationId: tenant.org.id, code: 'DIVA', name: 'Division A', colorHex: '#0F766E', priorityRank: 1, isDefault: true }),
      createBusinessUnit(appDb, { organizationId: tenant.org.id, code: 'DIVB', name: 'Division B', colorHex: '#2563EB', priorityRank: 2, isDefault: false }),
      createSupplier(appDb, { organizationId: tenant.org.id, businessName: 'Delta Importers', termDays: 30, defaultSupplierWarrantyDays: 90, isTaxFiler: true }),
      createCustomer(appDb, { organizationId: tenant.org.id, businessName: 'Delta Retail', termDays: 15, defaultDiscountPct: 0, isTaxFiler: true }),
    ]);
    const [{ product: prodA }, { product: prodB }] = await Promise.all([
      createProduct(appDb, { organizationId: tenant.org.id, name: 'OLED A', productType: 'stock', defaultBusinessUnitId: unitA.id, salePriceMajor: 2000, purchaseCostMajor: 1000, lowStockThreshold: 0, trackLots: true, trackSerials: false, trackShelfExpiry: false, warrantyCapPolicy: 'capped_by_supplier', supplierWarrantyBufferDays: 0 }),
      createProduct(appDb, { organizationId: tenant.org.id, name: 'Battery B', productType: 'stock', defaultBusinessUnitId: unitB.id, salePriceMajor: 2000, purchaseCostMajor: 1000, lowStockThreshold: 0, trackLots: true, trackSerials: false, trackShelfExpiry: false, warrantyCapPolicy: 'capped_by_supplier', supplierWarrantyBufferDays: 0 }),
    ]);

    /* Blocker 10: RBAC blocks viewer writes and clerk privileged operations */
    currentRole = 'viewer';
    expect(
      (await postJson(app, '/api/banking/vouchers', {
        docType: 'EP',
        voucherDate: today,
        bankAccountCode: NOMINAL_CODES.CASH_ON_HAND,
        offsetAccountCode: NOMINAL_CODES.OFFICE_MAINTENANCE,
        amountMajor: 500,
        memo: 'Blocked viewer expense',
      })).status
    ).toBe(403);

    currentRole = 'clerk';
    expect(
      (await postJson(app, '/api/accounting/journals', {
        entryDate: today,
        memo: 'Blocked clerk JV',
        lines: [
          { accountCode: NOMINAL_CODES.OFFICE_MAINTENANCE, debitMajor: 100 },
          { accountCode: NOMINAL_CODES.CASH_ON_HAND, creditMajor: 100 },
        ],
      })).status
    ).toBe(403);
    currentRole = 'owner';

    /* Blocker 9 + Control Account Guard */
    expect(
      (await postJson(app, '/api/accounting/journals', {
        entryDate: today,
        memo: 'Foreign unit test',
        lines: [
          { accountCode: NOMINAL_CODES.OFFICE_MAINTENANCE, debitMajor: 100, businessUnitId: randomUUID() },
          { accountCode: NOMINAL_CODES.CASH_ON_HAND, creditMajor: 100 },
        ],
      })).status
    ).toBe(400);
    expect(
      (await postJson(app, '/api/accounting/journals', {
        entryDate: today,
        memo: 'Direct control posting blocked',
        lines: [
          { accountCode: NOMINAL_CODES.DEBTORS, debitMajor: 100 },
          { accountCode: NOMINAL_CODES.CASH_ON_HAND, creditMajor: 100 },
        ],
      })).status
    ).toBe(400);

    /* Seed cash float before reversing EP */
    const floatRes = await postJson(app, '/api/accounting/journals', {
      entryDate: today,
      memo: 'Opening cash float',
      lines: [
        { accountCode: NOMINAL_CODES.CASH_ON_HAND, debitMajor: 1000 },
        { accountCode: NOMINAL_CODES.OWNER_CAPITAL, creditMajor: 1000 },
      ],
    });
    expect(floatRes.status).toBe(201);

    /* Blockers 1, 2 & 3: Reversing EP nets bank overview + cash P&L and blocks re-reversal */
    const epRes = await postJson(app, '/api/banking/vouchers', {
      docType: 'EP',
      voucherDate: today,
      bankAccountCode: NOMINAL_CODES.CASH_ON_HAND,
      offsetAccountCode: NOMINAL_CODES.OFFICE_MAINTENANCE,
      amountMajor: 250,
      memo: 'Cash expense to reverse',
    });
    expect(epRes.status).toBe(201);
    const epBody = (await epRes.json()) as { voucher: { id: string } };
    const revEpRes = await postJson(app, `/api/accounting/journals/${epBody.voucher.id}/reverse`, {
      reversalDate: today,
      reason: 'Entered twice',
    });
    expect(revEpRes.status).toBe(201);
    const revEpBody = (await revEpRes.json()) as { reversal: { reversalId: string } };
    expect(
      (await postJson(app, `/api/accounting/journals/${revEpBody.reversal.reversalId}/reverse`, {
        reversalDate: today,
        reason: 'Bad reversal of reversal',
      })).status
    ).toBe(409);

    const bankAfterRev = (await (await app.request('/api/banking/overview')).json()) as {
      bankAccounts: Array<{ code: string; balance: number }>;
    };
    expect(bankAfterRev.bankAccounts.find((b) => b.code === NOMINAL_CODES.CASH_ON_HAND)?.balance).toBe(1000);
    expect((await getAccountingStatements(appDb, tenant.org.id, 'cash')).profitAndLoss.operatingExpenses).toBe(0);

    /* Blocker 8: Repeated-product PO allocates sequentially; unordered product blocked */
    const poRes = await postJson(app, '/api/purchases/orders', {
      supplierId: supplier.id,
      orderDate: today,
      lines: [
        { productId: prodA.id, qty: 5, unitCostMajor: 1000 },
        { productId: prodA.id, qty: 5, unitCostMajor: 1000 },
      ],
    });
    expect(poRes.status).toBe(201);
    const poBody = (await poRes.json()) as { purchaseOrder: { id: string } };
    expect(
      (await postJson(app, '/api/purchases/bills', {
        supplierId: supplier.id,
        sourcePoId: poBody.purchaseOrder.id,
        billDate: today,
        lines: [{ productId: prodB.id, qty: 2, unitCostMajor: 1000, taxRatePct: 0 }],
      })).status
    ).toBe(400);
    expect(
      (await postJson(app, '/api/purchases/bills', {
        supplierId: supplier.id,
        sourcePoId: poBody.purchaseOrder.id,
        billDate: today,
        lines: [{ productId: prodA.id, qty: 6, unitCostMajor: 1000, taxRatePct: 0 }],
      })).status
    ).toBe(201);

    /* Blockers 4, 6 & 7: AP stays out of Khata AR and keeps per-unit TB & Cash Basis balanced */
    expect(
      (await postJson(app, '/api/purchases/payments', {
        supplierId: supplier.id,
        paymentDate: today,
        amountMajor: 5700,
        whtMajor: 300,
        bankAccountCode: NOMINAL_CODES.CURRENT_BANK,
        allocationMode: 'pro_rata',
      })).status
    ).toBe(201);

    const khataRes = (await (await app.request('/api/khata/overview')).json()) as {
      businessUnits: Array<{ id: string; openReceivable: number; cashCollected: number }>;
    };
    const khataUnitA = khataRes.businessUnits.find((u) => u.id === unitA.id);
    expect(khataUnitA?.openReceivable).toBe(0);
    expect(khataUnitA?.cashCollected).toBe(0);
    expect((await getAccountingStatements(appDb, tenant.org.id, 'accrual', unitA.id)).trialBalance.isBalanced).toBe(true);

    const cashBasisAfterVp = await getAccountingStatements(appDb, tenant.org.id, 'cash');
    expect(cashBasisAfterVp.trialBalance.isBalanced).toBe(true);
    const apCashRow = cashBasisAfterVp.trialBalance.rows.find((r) => r.accountCode === NOMINAL_CODES.TRADE_CREDITORS);
    expect((apCashRow?.netDebit ?? 0) - (apCashRow?.netCredit ?? 0)).toBe(0);

    /* Blocker 1: Direct reversal of sub-ledger SI journal is blocked */
    expect(
      (await postJson(app, '/api/sales/invoices', {
        customerId: customer.id,
        invoiceDate: today,
        lines: [{ productId: prodA.id, qty: 1, unitPriceMajor: 2000, taxRatePct: 0 }],
      })).status
    ).toBe(201);
    const reg = (await (await app.request('/api/accounting/journals')).json()) as {
      journals: Array<{ id: string; voucherType: string }>;
    };
    const siJournal = reg.journals.find((j) => j.voucherType === 'SI');
    expect(siJournal).toBeDefined();
    expect(
      (await postJson(app, `/api/accounting/journals/${siJournal?.id}/reverse`, {
        reversalDate: today,
        reason: 'Must fail',
      })).status
    ).toBe(409);
  });
});
