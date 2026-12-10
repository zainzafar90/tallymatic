import { describe, expect, it } from 'vitest';
import { createDb } from '@tezaccount/db';
import { createApp } from '../app.js';
import { todayIsoDate, type ActorRole } from '../infra/tenant-context.js';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tezaccount_admin@127.0.0.1:5435/tezaccount';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tezaccount_app:tezaccount_app_dev@127.0.0.1:5435/tezaccount';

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

describe.skipIf(!process.env.RUN_PG_TESTS)('Claim/Contra Lock Order, Fixed Assets & Supplier/Tax Cost Mask', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('prevents claim/receipt & contra/supplier-payment deadlocks and blocks fixed_assets, tax IRIS & supplier leaks', async () => {
    const sfx = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const { org } = await bootstrapTenantOrg(adminDb, { name: `R7 Audit ${sfx}`, slug: `r7-${sfx}` });
    const ownerId = await ensureOrgOwnerUser(adminDb, org.id, `r7-${sfx}@tezaccount.pk`);
    let sess = {
      organizationId: org.id, actorId: ownerId, actorRole: 'owner' as ActorRole,
      canOverrideWarranty: true, isOrgAdmin: true, hideCostAndMargin: false,
      permissions: undefined as Record<string, string[]> | undefined,
    };
    const app = createApp({ db: appDb, adminDb, resolveSession: async () => sess });

    /* Upgrade plan to executive */
    expect((await send(app, 'POST', '/api/platform/plan', { planCode: 'executive', billingCycle: 'monthly' })).status).toBe(200);

    /* Seed capital, division, parties, product */
    expect((await send(app, 'POST', '/api/accounting/journals', {
      entryDate: today, reference: `CAP-${sfx.slice(-4)}`, memo: 'Opening bank & cash capital',
      lines: [
        { accountCode: NOMINAL_CODES.CURRENT_BANK, debitMajor: '500000', creditMajor: '0' },
        { accountCode: NOMINAL_CODES.CASH_ON_HAND, debitMajor: '100000', creditMajor: '0' },
        { accountCode: NOMINAL_CODES.OWNER_CAPITAL, debitMajor: '0', creditMajor: '600000' },
      ],
    }, `cap-${sfx}`)).status).toBe(201);

    const buA = ((await (await send(app, 'POST', '/api/masters/business-units', { code: 'UA', name: 'Unit A', priorityRank: 1 })).json()) as { businessUnit: { id: string } }).businessUnit.id;
    const sup = ((await (await send(app, 'POST', '/api/masters/suppliers', { businessName: 'R7 Supplier', termDays: 0 })).json()) as { supplier: { id: string } }).supplier.id;
    const cust = ((await (await send(app, 'POST', '/api/masters/customers', { businessName: 'R7 Customer', termDays: 0, linkedSupplierId: sup })).json()) as { customer: { id: string } }).customer.id;
    const pA = ((await (await send(app, 'POST', '/api/masters/products', {
      code: `P-${sfx.slice(-4)}`, name: 'Warranty Item', defaultBusinessUnitId: buA,
      purchaseCostMajor: '400', salePriceMajor: '1000', defaultCustomerWarrantyDays: 90, defaultSupplierWarrantyDays: 180,
    })).json()) as { product: { id: string } }).product.id;

    /* Seed supplier bill and payment */
    const seedBill = ((await (await send(app, 'POST', '/api/purchases/bills', {
      supplierId: sup, billDate: today,
      lines: [{ productId: pA, qty: 30, unitCostMajor: '400', taxRatePct: 18, supplierWarrantyDays: 180 }],
    }, `s-vi-${sfx}`)).json()) as { bill: { id: string } }).bill.id;
    const seedPay = ((await (await send(app, 'POST', '/api/purchases/payments', {
      supplierId: sup, billId: seedBill, paymentDate: today, amountMajor: '1000', whtMajor: '100',
      paymentMode: 'bank_transfer', bankAccountCode: NOMINAL_CODES.CURRENT_BANK, allocationMode: 'pro_rata',
    }, `s-vp-${sfx}`)).json()) as { payment: { id: string } }).payment.id;

    /* Capitalize fixed asset */
    expect((await send(app, 'POST', '/api/fixed-assets', {
      assetCode: `FA-${sfx.slice(-4)}`, name: 'Test Press', acquisitionDate: today,
      costMajor: 120000, salvageMajor: 20000, usefulLifeMonths: 10, depreciationMethod: 'slm',
      fundingAccountCode: NOMINAL_CODES.CURRENT_BANK, capitalizeInLedger: true,
    })).status).toBe(201);

    /* 1. Concurrent claim vs receipt */
    for (let round = 0; round < 3; round++) {
      const siId = ((await (await send(app, 'POST', '/api/sales/invoices', {
        customerId: cust, invoiceDate: today, lines: [{ productId: pA, qty: 2, taxRatePct: 0 }],
      }, `clm-si-${round}-${sfx}`)).json()) as { invoiceId: string }).invoiceId;
      const detail = (await (await app.request(`/api/sales/invoices/${siId}/detail`)).json()) as { lines: Array<{ id: string }> };
      const lineId = detail.lines[0]?.id ?? '';

      const [clmRes, rcpRes] = await Promise.all([
        send(app, 'POST', '/api/claims', {
          customerId: cust, invoiceId: siId, invoiceLineId: lineId,
          claimDate: today, qty: 1, resolution: 'invoice_credit', approvedAmountMajor: '1000', reason: 'Concurrent test',
        }, `clm-${round}-${sfx}`),
        send(app, 'POST', '/api/sales/tranches', {
          customerId: cust, invoiceId: siId, paymentDate: today, amountMajor: '1000',
          paymentMode: 'cash', bankAccountCode: NOMINAL_CODES.CASH_ON_HAND, allocationMode: 'pro_rata',
        }, `tr-${round}-${sfx}`),
      ]);

      expect(clmRes.status, await clmRes.clone().text()).toBe(201);
      expect(rcpRes.status, await rcpRes.clone().text()).toBe(201);
    }

    /* 2. Concurrent contra vs supplier payment */
    for (let round = 0; round < 3; round++) {
      const siId = ((await (await send(app, 'POST', '/api/sales/invoices', {
        customerId: cust, invoiceDate: today, lines: [{ productId: pA, qty: 2, taxRatePct: 0 }],
      }, `cnt-si-${round}-${sfx}`)).json()) as { invoiceId: string }).invoiceId;
      const viId = ((await (await send(app, 'POST', '/api/purchases/bills', {
        supplierId: sup, billDate: today, lines: [{ productId: pA, qty: 5, unitCostMajor: '400', taxRatePct: 0 }],
      }, `cnt-vi-${round}-${sfx}`)).json()) as { bill: { id: string } }).bill.id;

      const [contraRes, vpRes] = await Promise.all([
        send(app, 'POST', '/api/banking/contra', {
          contraDate: today, customerId: cust, supplierId: sup, invoiceId: siId, billId: viId, amountMajor: '1000',
        }, `cnt-${round}-${sfx}`),
        send(app, 'POST', '/api/purchases/payments', {
          supplierId: sup, billId: viId, paymentDate: today, amountMajor: '500',
          paymentMode: 'bank_transfer', bankAccountCode: NOMINAL_CODES.CURRENT_BANK, allocationMode: 'pro_rata',
        }, `vp-${round}-${sfx}`),
      ]);

      expect(contraRes.status, await contraRes.clone().text()).toBe(201);
      expect(vpRes.status, await vpRes.clone().text()).toBe(201);
    }

    /* 3. Concurrent inline-paid bill vs payment */
    const [inlineBillRes, concPayRes] = await Promise.all([
      send(app, 'POST', '/api/purchases/bills', {
        supplierId: sup, billDate: today, lines: [{ productId: pA, qty: 2, unitCostMajor: '400', taxRatePct: 0 }],
        inlinePayment: { amountMajor: '400', paymentMode: 'bank_transfer', bankAccountCode: NOMINAL_CODES.CURRENT_BANK },
      }, `inl-vi-${sfx}`),
      send(app, 'POST', '/api/purchases/payments', {
        supplierId: sup, billId: seedBill, paymentDate: today, amountMajor: '200',
        paymentMode: 'bank_transfer', bankAccountCode: NOMINAL_CODES.CURRENT_BANK, allocationMode: 'pro_rata',
      }, `inl-vp-${sfx}`),
    ]);

    expect(inlineBillRes.status, await inlineBillRes.clone().text()).toBe(201);
    expect(concPayRes.status, await concPayRes.clone().text()).toBe(201);

    /* 4. Owner fixed_assets run and export */
    const faOwnRun = await send(app, 'POST', '/api/reports/run', { engineId: 'fixed_assets', basis: 'accrual' });

    expect(faOwnRun.status).toBe(200);
    const faOwnBody = (await faOwnRun.json()) as { report: { rows: Array<{ cost: number }> } };

    expect(faOwnBody.report.rows.some((r) => r.cost === 120000)).toBe(true);
    expect((await send(app, 'POST', '/api/reports/export', { engineId: 'fixed_assets', basis: 'accrual', format: 'csv' })).status).toBe(200);

    /* 5. Cost-hidden member restrictions */
    sess = {
      organizationId: org.id, actorId: ownerId, actorRole: 'clerk', canOverrideWarranty: false,
      isOrgAdmin: false, hideCostAndMargin: true,
      permissions: { sales_invoices: ['view'], suppliers: ['view'], supplier_payments: ['view'] },
    };

    expect((await send(app, 'POST', '/api/reports/run', { engineId: 'fixed_assets', basis: 'accrual' })).status).toBe(403);
    expect((await send(app, 'POST', '/api/reports/export', { engineId: 'fixed_assets', basis: 'accrual', format: 'csv' })).status).toBe(403);
    expect((await send(app, 'POST', '/api/reports/run', { engineId: 'order_pipeline', presetName: 'Purchase Orders Detail Pending' })).status).toBe(403);
    expect((await send(app, 'POST', '/api/reports/run', { engineId: 'party_statements', presetName: 'Supplier Balances Statement' })).status).toBe(403);

    const combinedStmt = (await (await send(app, 'POST', '/api/reports/run', {
      engineId: 'party_statements', presetName: 'Combined Account Balances Summary',
    })).json()) as { report: { rows: Array<{ role: string }> } };

    expect(combinedStmt.report.rows.every((r) => r.role === 'Customer')).toBe(true);

    expect((await app.request('/api/tax/iris/annex-h1?fromDate=2020-01-01&toDate=2099-12-31')).status).toBe(403);
    expect((await app.request('/api/tax/iris/annex-j?fromDate=2020-01-01&toDate=2099-12-31')).status).toBe(403);

    const taxMask = (await (await app.request('/api/tax/overview')).json()) as { summary: { inputGst: number; whtPayable: number } };

    expect(taxMask.summary.inputGst).toBe(0);
    expect(taxMask.summary.whtPayable).toBe(0);

    expect((await app.request(`/api/purchases/payments/${seedPay}/detail`)).status).toBe(403);
    expect((await app.request(`/api/purchases/payments/${seedPay}/pdf`)).status).toBe(403);
    expect((await app.request(`/api/purchases/suppliers/${sup}/statement`)).status).toBe(403);
    expect((await app.request(`/api/purchases/suppliers/${sup}/statement/pdf`)).status).toBe(403);
  });
});
