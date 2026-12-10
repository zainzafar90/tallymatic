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

describe.skipIf(!process.env.RUN_PG_TESTS)('No-Key-Update Party Locks & Banking/Dashboard Cost Mask', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('prevents VC vs transfer/swap/landed-cost deadlocks and blocks banking/dashboard supplier payment leaks', async () => {
    const sfx = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const { org } = await bootstrapTenantOrg(adminDb, { name: `R8 Audit ${sfx}`, slug: `r8-${sfx}` });
    const ownerId = await ensureOrgOwnerUser(adminDb, org.id, `r8-${sfx}@tezaccount.pk`);
    let sess = {
      organizationId: org.id, actorId: ownerId, actorRole: 'owner' as ActorRole,
      canOverrideWarranty: true, isOrgAdmin: true, hideCostAndMargin: false,
      permissions: undefined as Record<string, string[]> | undefined,
    };
    const app = createApp({ db: appDb, adminDb, resolveSession: async () => sess });

    expect((await send(app, 'POST', '/api/platform/plan', { planCode: 'executive', billingCycle: 'monthly' })).status).toBe(200);
    expect((await send(app, 'POST', '/api/accounting/journals', {
      entryDate: today, reference: `CAP-${sfx.slice(-4)}`, memo: 'Opening bank capital',
      lines: [
        { accountCode: NOMINAL_CODES.CURRENT_BANK, debitMajor: '100000', creditMajor: '0' },
        { accountCode: NOMINAL_CODES.OWNER_CAPITAL, debitMajor: '0', creditMajor: '100000' },
      ],
    }, `cap-${sfx}`)).status).toBe(201);

    const buA = ((await (await send(app, 'POST', '/api/masters/business-units', { code: 'UA', name: 'Unit A', priorityRank: 1 })).json()) as { businessUnit: { id: string } }).businessUnit.id;
    const cust = ((await (await send(app, 'POST', '/api/masters/customers', { businessName: 'R8 Cust', termDays: 0 })).json()) as { customer: { id: string } }).customer.id;
    const sup = ((await (await send(app, 'POST', '/api/masters/suppliers', { businessName: 'R8 Sup', termDays: 0 })).json()) as { supplier: { id: string } }).supplier.id;
    const prod = ((await (await send(app, 'POST', '/api/masters/products', {
      code: `P-${sfx.slice(-4)}`, name: 'Swap Item', defaultBusinessUnitId: buA,
      purchaseCostMajor: '500', salePriceMajor: '1500', defaultCustomerWarrantyDays: 90, defaultSupplierWarrantyDays: 180,
    })).json()) as { product: { id: string } }).product.id;
    const wh2 = ((await (await send(app, 'POST', '/api/inventory/warehouses', { code: `W2-${sfx.slice(-3)}`, name: 'Godown 2' })).json()) as { warehouse: { id: string } }).warehouse.id;
    const whOv = (await (await app.request('/api/inventory/warehouses-overview')).json()) as { warehouses: Array<{ id: string; isDefault: boolean }> };
    const mainWh = whOv.warehouses.find((w) => w.isDefault)?.id ?? '';

    const vi1 = ((await (await send(app, 'POST', '/api/purchases/bills', {
      supplierId: sup, billDate: today,
      lines: [{ productId: prod, qty: 40, unitCostMajor: '500', taxRatePct: 0, supplierWarrantyDays: 180 }],
    }, `vi1-${sfx}`)).json()) as { bill: { id: string } }).bill.id;
    const si1 = ((await (await send(app, 'POST', '/api/sales/invoices', {
      customerId: cust, invoiceDate: today, lines: [{ productId: prod, qty: 10, taxRatePct: 0 }],
    }, `si1-${sfx}`)).json()) as { invoiceId: string }).invoiceId;
    const siLineId = ((await (await app.request(`/api/sales/invoices/${si1}/detail`)).json()) as { lines: Array<{ id: string }> }).lines[0]?.id ?? '';

    /* 1. Concurrent VC vs warehouse transfer */
    for (let r = 0; r < 3; r++) {
      const [vcRes, trRes] = await Promise.all([
        send(app, 'POST', '/api/purchases/credits', {
          supplierId: sup, creditDate: today, billId: vi1, productId: prod, qty: 1, reason: 'Concurrent VC',
        }, `vc-tr-${r}-${sfx}`),
        send(app, 'POST', '/api/inventory/transfers', {
          transferDate: today, fromWarehouseId: mainWh, toWarehouseId: wh2, productId: prod, qty: 1,
        }, `tr-vc-${r}-${sfx}`),
      ]);

      expect(vcRes.status, await vcRes.clone().text()).toBe(201);
      expect(trRes.status, await trRes.clone().text()).toBe(201);
    }

    /* 2. Concurrent VC vs direct_swap claim */
    for (let r = 0; r < 3; r++) {
      const [vcRes, swapRes] = await Promise.all([
        send(app, 'POST', '/api/purchases/credits', {
          supplierId: sup, creditDate: today, billId: vi1, productId: prod, qty: 1, reason: 'Concurrent VC swap',
        }, `vc-sw-${r}-${sfx}`),
        send(app, 'POST', '/api/claims', {
          customerId: cust, invoiceId: si1, invoiceLineId: siLineId,
          claimDate: today, qty: 1, resolution: 'direct_swap', reason: 'Concurrent direct swap',
        }, `sw-vc-${r}-${sfx}`),
      ]);

      expect(vcRes.status, await vcRes.clone().text()).toBe(201);
      expect(swapRes.status, await swapRes.clone().text()).toBe(201);
    }

    /* 3. Concurrent void bill vs landed cost (both different-bill & same-bill serialization) */
    const mfgBefore = (await (await app.request('/api/manufacturing/overview')).json()) as { eligibleCostLayers: Array<{ id: string }> };
    const existingIds = new Set(mfgBefore.eligibleCostLayers.map((l) => l.id));
    const vi1LayerId = mfgBefore.eligibleCostLayers[0]?.id ?? '';
    const viVoid = ((await (await send(app, 'POST', '/api/purchases/bills', {
      supplierId: sup, billDate: today, lines: [{ productId: prod, qty: 2, unitCostMajor: '500', taxRatePct: 0 }],
    }, `viv-${sfx}`)).json()) as { bill: { id: string } }).bill.id;
    const mfgAfter = (await (await app.request('/api/manufacturing/overview')).json()) as { eligibleCostLayers: Array<{ id: string }> };
    const viVoidLayerId = mfgAfter.eligibleCostLayers.find((l) => !existingIds.has(l.id))?.id ?? '';

    /* Same-bill race: exactly one wins, other cleanly rejects 4xx (zero 5xx/deadlock) */
    const [sameVoid, sameLnd] = await Promise.all([
      send(app, 'POST', `/api/purchases/bills/${viVoid}/void`, { voidDate: today, reason: 'Void same-bill race' }, `vv-same-${sfx}`),
      send(app, 'POST', '/api/manufacturing/landed-costs', {
        date: today, reference: `LND-S-${sfx.slice(-4)}`, supplierId: sup, allocationMethod: 'by_value',
        totalChargesMajor: 200, targetCostLayerIds: [viVoidLayerId],
      }, `vl-same-${sfx}`),
    ]);
    const validRace =
      (sameVoid.status === 200 && sameLnd.status >= 400 && sameLnd.status < 500) ||
      (sameLnd.status === 201 && sameVoid.status >= 400 && sameVoid.status < 500);

    expect(validRace, `sameVoid=${sameVoid.status} sameLnd=${sameLnd.status}`).toBe(true);

    /* Different-bill concurrency: void viVoid2 while landing cost on vi1 -> both succeed */
    const viVoid2 = ((await (await send(app, 'POST', '/api/purchases/bills', {
      supplierId: sup, billDate: today, lines: [{ productId: prod, qty: 2, unitCostMajor: '500', taxRatePct: 0 }],
    }, `viv2-${sfx}`)).json()) as { bill: { id: string } }).bill.id;
    const [voidRes, lndRes] = await Promise.all([
      send(app, 'POST', `/api/purchases/bills/${viVoid2}/void`, { voidDate: today, reason: 'Void concurrent' }, `vv-${sfx}`),
      send(app, 'POST', '/api/manufacturing/landed-costs', {
        date: today, reference: `LND-${sfx.slice(-4)}`, supplierId: sup, allocationMethod: 'by_value',
        totalChargesMajor: 200, targetCostLayerIds: [vi1LayerId],
      }, `vl-${sfx}`),
    ]);

    expect(voidRes.status, await voidRes.clone().text()).toBe(200);
    expect(lndRes.status, await lndRes.clone().text()).toBe(201);

    /* 4. Seed SR (+15,000), VP (-4,000), PDCR, PDCP */
    expect((await send(app, 'POST', '/api/sales/tranches', {
      customerId: cust, invoiceId: si1, paymentDate: today, amountMajor: '15000',
      paymentMode: 'bank_transfer', bankAccountCode: NOMINAL_CODES.CURRENT_BANK, allocationMode: 'pro_rata',
    }, `sr-${sfx}`)).status).toBe(201);
    expect((await send(app, 'POST', '/api/purchases/payments', {
      supplierId: sup, billId: vi1, paymentDate: today, amountMajor: '4000',
      paymentMode: 'bank_transfer', bankAccountCode: NOMINAL_CODES.CURRENT_BANK, allocationMode: 'pro_rata',
    }, `vp-${sfx}`)).status).toBe(201);
    expect((await send(app, 'POST', '/api/banking/pdcs', {
      direction: 'PDCR', partyId: cust, bankAccountCode: NOMINAL_CODES.CURRENT_BANK,
      issuingBankName: 'HBL', chequeNumber: `CR-${sfx.slice(-4)}`, chequeDate: today, depositDate: today, amountMajor: '2222',
    }, `pdcr-${sfx}`)).status).toBe(201);
    expect((await send(app, 'POST', '/api/banking/pdcs', {
      direction: 'PDCP', partyId: sup, bankAccountCode: NOMINAL_CODES.CURRENT_BANK,
      issuingBankName: 'MCB', chequeNumber: `CP-${sfx.slice(-4)}`, chequeDate: today, depositDate: today, amountMajor: '3333',
    }, `pdcp-${sfx}`)).status).toBe(201);

    const bankAccts = (await (await app.request('/api/banking/accounts')).json()) as { accounts: Array<{ id: string; code: string; balance: number }> };
    const bankId = bankAccts.accounts.find((a) => a.code === NOMINAL_CODES.CURRENT_BANK)?.id ?? '';

    expect(bankAccts.accounts.find((a) => a.id === bankId)?.balance).toBe(111000);

    /* 5. Role without bank_accounts:view gets 403 */
    sess = {
      organizationId: org.id, actorId: ownerId, actorRole: 'clerk', canOverrideWarranty: false,
      isOrgAdmin: false, hideCostAndMargin: true, permissions: { sales_invoices: ['view'] },
    };
    expect((await app.request('/api/banking/overview')).status).toBe(403);
    expect((await app.request('/api/banking/activity')).status).toBe(403);
    expect((await app.request(`/api/banking/accounts/${bankId}/ledger`)).status).toBe(403);
    expect((await app.request(`/api/banking/accounts/${bankId}/reconciliation`)).status).toBe(403);

    /* 6. Cost-hidden member sees masked banking */
    sess = {
      organizationId: org.id, actorId: ownerId, actorRole: 'clerk', canOverrideWarranty: false,
      isOrgAdmin: false, hideCostAndMargin: true,
      permissions: { bank_accounts: ['view'], bank_reconciliation: ['view'] },
    };
    expect((await app.request(`/api/banking/accounts/${bankId}/reconciliation`)).status).toBe(403);

    const actMask = (await (await app.request('/api/banking/activity')).json()) as { rows: Array<{ voucherType: string }> };
    const ldgMask = (await (await app.request(`/api/banking/accounts/${bankId}/ledger`)).json()) as { closingBalance: number; rows: Array<{ typeLabel: string; voucherType: string }> };
    const ovMask = (await (await app.request('/api/banking/overview')).json()) as {
      summary: { totalCashAndBank: number; openPayablePdcs: number };
      bankAccounts: Array<{ id: string; balance: number }>;
      pdcs: Array<{ direction: string }>;
      suppliers: unknown[];
    };
    const acctsMask = (await (await app.request('/api/banking/accounts')).json()) as { accounts: Array<{ id: string; balance: number }> };
    const dashMask = (await (await app.request('/api/dashboard/overview?role=executive')).json()) as {
      kpis: { cashAndBank: number; payablesOpenBills: number | null; pendingPdcp: number | null };
      topSuppliers: unknown[];
      topOpenBills: unknown[];
    };

    expect(actMask.rows.some((r) => r.voucherType === 'VP' || r.voucherType === 'VPW')).toBe(false);
    expect(ldgMask.rows.some((r) => r.typeLabel === 'Supplier Payment')).toBe(false);
    expect(ldgMask.rows.every((r) => r.voucherType.length > 0)).toBe(true);
    expect(ldgMask.closingBalance).toBe(115000);
    expect(ovMask.bankAccounts.find((a) => a.id === bankId)?.balance).toBe(115000);
    expect(ovMask.pdcs.every((p) => p.direction === 'PDCR')).toBe(true);
    expect(ovMask.summary.openPayablePdcs).toBe(0);
    expect(ovMask.suppliers).toHaveLength(0);
    expect(acctsMask.accounts.find((a) => a.id === bankId)?.balance).toBe(115000);
    expect(dashMask.kpis.cashAndBank).toBe(115000);
    expect(dashMask.kpis.payablesOpenBills).toBeNull();
    expect(dashMask.kpis.pendingPdcp).toBeNull();
    expect(dashMask.topSuppliers).toHaveLength(0);
    expect(dashMask.topOpenBills).toHaveLength(0);

    const bankRpt = (await (await send(app, 'POST', '/api/reports/run', {
      engineId: 'cash_bank_reconciliation', presetName: 'Bank Balances',
    })).json()) as { report: { rows: Array<{ code: string; bookBalance: number; pendingPdcs: number }> } };

    expect(bankRpt.report.rows.find((r) => r.code === NOMINAL_CODES.CURRENT_BANK)?.bookBalance).toBe(115000);
    expect(bankRpt.report.rows.find((r) => r.code === NOMINAL_CODES.CURRENT_BANK)?.pendingPdcs).toBe(1);
    expect((await send(app, 'POST', '/api/reports/run', { engineId: 'analytical_crosstab', dataset: 'bank' })).status).toBe(403);
  });
});
