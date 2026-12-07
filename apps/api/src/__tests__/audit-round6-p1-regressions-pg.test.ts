import { describe, expect, it } from 'vitest';
import { createDb, interUnitClearingEntries, withTenantTx } from '@tallymatic/db';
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

describe.skipIf(!process.env.RUN_PG_TESTS)('Audit Round 6 — Concurrent Receipt/SC Lock Order, Overview Cost Mask & Supplier Clearing Mask', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('prevents receipt vs sales-credit deadlocks, masks warehouse/mfg/project/asset costs, and hides supplier clearings', async () => {
    const sfx = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const { org } = await bootstrapTenantOrg(adminDb, { name: `R6 Audit ${sfx}`, slug: `r6-${sfx}` });
    const ownerId = await ensureOrgOwnerUser(adminDb, org.id, `r6-${sfx}@tallymatic.pk`);
    let sess = {
      organizationId: org.id, actorId: ownerId, actorRole: 'owner' as ActorRole,
      canOverrideWarranty: true, isOrgAdmin: true, hideCostAndMargin: false,
      permissions: undefined as Record<string, string[]> | undefined,
    };
    const app = createApp({ db: appDb, adminDb, resolveSession: async () => sess });

    /* Seed 2 divisions, 2 warehouses, customer, product (cost 400, price 1000), project */
    const buA = ((await (await send(app, 'POST', '/api/masters/business-units', { code: 'UA', name: 'Unit A', priorityRank: 1 })).json()) as { businessUnit: { id: string } }).businessUnit.id;
    const buB = ((await (await send(app, 'POST', '/api/masters/business-units', { code: 'UB', name: 'Unit B', priorityRank: 2 })).json()) as { businessUnit: { id: string } }).businessUnit.id;
    const cust = ((await (await send(app, 'POST', '/api/masters/customers', { businessName: 'Concur Cust', termDays: 0 })).json()) as { customer: { id: string } }).customer.id;
    const pA = ((await (await send(app, 'POST', '/api/masters/products', { code: `A-${sfx.slice(-4)}`, name: 'Item A', defaultBusinessUnitId: buA, purchaseCostMajor: '400', salePriceMajor: '1000' })).json()) as { product: { id: string } }).product.id;

    expect((await send(app, 'POST', '/api/inventory/adjustments', { direction: 'in', date: today, productId: pA, qty: 20, unitCostMajor: '400' }, `in-${sfx}`)).status).toBe(201);
    const wh2 = ((await (await send(app, 'POST', '/api/inventory/warehouses', { code: `W2-${sfx.slice(-3)}`, name: 'Godown 2' })).json()) as { warehouse: { id: string } }).warehouse.id;
    const whOverviewOwner = (await (await app.request('/api/inventory/warehouses-overview')).json()) as { warehouses: Array<{ id: string; isDefault: boolean }> };
    const mainWh = whOverviewOwner.warehouses.find((w) => w.isDefault)?.id ?? '';

    expect((await send(app, 'POST', '/api/inventory/transfers', { transferDate: today, fromWarehouseId: mainWh, toWarehouseId: wh2, productId: pA, qty: 1 }, `tr-${sfx}`)).status).toBe(201);

    const proj = ((await (await send(app, 'POST', '/api/projects-budgets/projects', { code: `PR-${sfx.slice(-3)}`, name: 'Proj 1', budgetMajor: '5000' })).json()) as { project: { id: string } }).project.id;

    expect((await send(app, 'POST', '/api/accounting/journals', {
      entryDate: today, reference: `PJ-${sfx.slice(-4)}`, memo: 'Project COGS & Sales',
      lines: [
        { accountCode: NOMINAL_CODES.CASH_ON_HAND, debitMajor: '600', creditMajor: '0', projectId: proj, businessUnitId: buA },
        { accountCode: NOMINAL_CODES.COGS, debitMajor: '400', creditMajor: '0', projectId: proj, businessUnitId: buA },
        { accountCode: NOMINAL_CODES.SALES_INCOME, debitMajor: '0', creditMajor: '1000', projectId: proj, businessUnitId: buA },
      ],
    }, `pjn-${sfx}`)).status).toBe(201);

    /* 1. Codex P1#1: Two-session concurrent Receipt + Sales Credit on same invoice & customer — ZERO deadlocks */
    for (let round = 0; round < 3; round++) {
      const siId = ((await (await send(app, 'POST', '/api/sales/invoices', {
        customerId: cust, invoiceDate: today, lines: [{ productId: pA, qty: 2, taxRatePct: 0 }],
      }, `csi-${round}-${sfx}`)).json()) as { invoiceId: string }).invoiceId;

      const [rcpRes, scRes] = await Promise.all([
        send(app, 'POST', '/api/sales/tranches', {
          customerId: cust, invoiceId: siId, paymentDate: today, amountMajor: '1000',
          paymentMode: 'cash', bankAccountCode: NOMINAL_CODES.CASH_ON_HAND, allocationMode: 'pro_rata',
        }, `crcp-${round}-${sfx}`),
        send(app, 'POST', '/api/sales/credits', {
          invoiceId: siId, creditDate: today, restockType: 'good_stock', lines: [{ productId: pA, qty: 1 }],
        }, `csc-${round}-${sfx}`),
      ]);

      expect(rcpRes.status).toBe(201);
      expect(scRes.status).toBe(201);
    }

    /* Seed a supplier_credit_cross_offset clearing row to verify Codex P1#3 */
    await withTenantTx(appDb, org.id, async (tx) => {
      await tx.insert(interUnitClearingEntries).values({
        organizationId: org.id,
        entryDate: today,
        reason: 'supplier_credit_cross_offset',
        fromUnitId: buA,
        toUnitId: buB,
        amountMinor: 77_700n,
        sourceEntityType: 'supplier_credit',
        sourceEntityId: buA,
        notes: 'Secret supplier credit offset',
      });
    });

    /* Verify owner sees real costs and supplier clearings */
    const whOwn = (await (await app.request('/api/inventory/warehouses-overview')).json()) as { transfers: Array<{ totalCost: number }> };
    const mfgOwn = (await (await app.request('/api/manufacturing/overview')).json()) as { eligibleCostLayers: Array<{ unitCost: number }> };
    const prjOwn = (await (await app.request('/api/projects-budgets/overview')).json()) as { projects: Array<{ costOfSales: number; netProfit: number }> };
    const stmtOwn = (await (await app.request('/api/accounting/statements')).json()) as { clearings: Array<{ reason: string; amount: number }> };

    expect(whOwn.transfers[0]?.totalCost).toBe(400);
    expect(mfgOwn.eligibleCostLayers.some((l) => l.unitCost === 400)).toBe(true);
    expect(prjOwn.projects[0]?.costOfSales).toBe(400);
    expect(stmtOwn.clearings.some((c) => c.reason === 'supplier_credit_cross_offset' && c.amount === 777)).toBe(true);

    /* 2 & 3. Codex P1#2 & P1#3: Restricted actor sees 0 costs across overviews and ZERO supplier clearings in statements & reports */
    sess = {
      organizationId: org.id, actorId: ownerId, actorRole: 'clerk', canOverrideWarranty: false,
      isOrgAdmin: false, hideCostAndMargin: true, permissions: { sales_invoices: ['view'] },
    };

    const whMask = (await (await app.request('/api/inventory/warehouses-overview')).json()) as { transfers: Array<{ totalCost: number }> };
    const mfgMask = (await (await app.request('/api/manufacturing/overview')).json()) as { eligibleCostLayers: Array<{ unitCost: number; landedPerUnit: number }> };
    const prjMask = (await (await app.request('/api/projects-budgets/overview')).json()) as { projects: Array<{ costOfSales: number; netProfit: number }> };
    const stmtMask = (await (await app.request('/api/accounting/statements')).json()) as { clearings: Array<{ reason: string }> };

    expect(whMask.transfers[0]?.totalCost).toBe(0);
    expect(mfgMask.eligibleCostLayers.every((l) => l.unitCost === 0 && l.landedPerUnit === 0)).toBe(true);
    expect(prjMask.projects[0]?.costOfSales).toBe(0);
    expect(prjMask.projects[0]?.netProfit).toBe(0);
    expect(stmtMask.clearings.some((c) => c.reason === 'supplier_credit_cross_offset')).toBe(false);

    const clrRpt = (await (await send(app, 'POST', '/api/reports/run', {
      engineId: 'business_unit_settlement', presetName: 'Inter-Division Clearing Ledger',
    })).json()) as { report: { rows: Array<{ reason: string }> } };

    expect(clrRpt.report.rows.some((r) => r.reason === 'supplier_credit_cross_offset')).toBe(false);

    const buRpt = (await (await send(app, 'POST', '/api/reports/run', {
      engineId: 'business_unit_settlement', presetName: 'Division Cashbox & Tranche Settlement',
    })).json()) as { report: { rows: Array<{ code: string; clearingDue: number }> } };

    expect(buRpt.report.rows.find((r) => r.code === 'UB')?.clearingDue).toBe(0);
  });
});
