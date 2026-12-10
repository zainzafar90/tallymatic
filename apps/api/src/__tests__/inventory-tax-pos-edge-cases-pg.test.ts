import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb, salesInvoices, withTenantTx } from '@tezaccount/db';
import { createApp } from '../app.js';
import { mapRoleCapabilities, todayIsoDate, type ActorRole } from '../infra/tenant-context.js';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { createBusinessUnit } from '../modules/masters/business-unit-masters.service.js';
import { createCustomer } from '../modules/masters/customer-masters.service.js';
import { createProduct } from '../modules/masters/product-masters.service.js';
import { createSupplier } from '../modules/masters/supplier-masters.service.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tezaccount_admin@127.0.0.1:5435/tezaccount';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tezaccount_app:tezaccount_app_dev@127.0.0.1:5435/tezaccount';

function sendJson(app: ReturnType<typeof createApp>, method: string, path: string, body: unknown) {
  return app.request(path, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Inventory, Tax & POS Edge-Case Regressions', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('closes POS atomicity/tender/pack-UOM, quarantine transfer, IRIS CSV/H1, FX, RBAC, lock-date, and tenant task guards', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const tenantA = await bootstrapTenantOrg(adminDb, { name: `W2HardA ${suffix}`, slug: `w2ha-${suffix}` });
    const tenantB = await bootstrapTenantOrg(adminDb, { name: `W2HardB ${suffix}`, slug: `w2hb-${suffix}` });
    const ownerA = await ensureOrgOwnerUser(adminDb, tenantA.org.id, `w2ha-${suffix}@tezaccount.pk`);
    await adminDb.execute(sql`UPDATE organizations SET ntn = '1234567-8', stn = '1234567890123' WHERE id = ${tenantA.org.id}`);
    const ownerB = await ensureOrgOwnerUser(adminDb, tenantB.org.id, `w2hb-${suffix}@tezaccount.pk`);

    let actorId = ownerA;
    let actorRole: ActorRole = 'owner';
    let isOrgAdmin = true;
    const app = createApp({
      db: appDb,
      adminDb,
      resolveSession: async () => ({
        organizationId: tenantA.org.id,
        actorId,
        actorRole,
        canOverrideWarranty: actorRole === 'owner' || actorRole === 'manager',
        isOrgAdmin,
      }),
    });

    /* Blocker #9: unknown role fails closed; custom Admin cannot become owner */
    expect(mapRoleCapabilities('Random Intern').actorRole).toBe('viewer');
    expect(mapRoleCapabilities('Admin').actorRole).toBe('manager');

    const preflight = await app.request('/api/governance/roles/00000000-0000-0000-0000-000000000000/permissions', {
      method: 'OPTIONS',
      headers: { Origin: 'http://127.0.0.1:4000', 'Access-Control-Request-Method': 'PUT' },
    });
    expect(preflight.headers.get('access-control-allow-methods') ?? '').toContain('PUT');

    /* Blocker #9: cannot deactivate last active org admin */
    expect((await sendJson(app, 'PATCH', `/api/governance/members/${ownerA}/policy`, { status: 'inactive' })).status).toBe(409);

    /* Blocker #10: fixed_date requires fixedLockDate */
    expect((await sendJson(app, 'PATCH', `/api/governance/members/${ownerA}/policy`, { lockMode: 'fixed_date', fixedLockDate: null })).status).toBe(400);

    /* Blocker #9 & #12: clerk can request approval; self-approval rejected */
    actorRole = 'clerk';
    isOrgAdmin = false;
    const clerkAppr = await sendJson(app, 'POST', '/api/governance/approvals', {
      entityType: 'purchase_order',
      entityId: randomUUID(),
      notes: 'Clerk requested',
    });
    expect(clerkAppr.status).toBe(201);
    const { approval } = (await clerkAppr.json()) as { approval: { id: string } };
    actorRole = 'owner';
    isOrgAdmin = true;
    expect((await sendJson(app, 'POST', `/api/governance/approvals/${approval.id}/decide`, { decision: 'approved' })).status).toBe(403);

    /* Blocker #4: cross-tenant task assignee rejected */
    expect((await sendJson(app, 'POST', '/api/governance/tasks', { title: 'Cross-tenant leak', assigneeId: ownerB })).status).toBe(400);

    /* Setup inventory masters with formula-injection name for Blocker #8 */
    const [{ businessUnit }, { supplier }, { customer }] = await Promise.all([
      createBusinessUnit(appDb, { organizationId: tenantA.org.id, code: 'GEN', name: 'General', colorHex: '#0F766E', priorityRank: 1, isDefault: true }),
      createSupplier(appDb, { organizationId: tenantA.org.id, businessName: 'Dist Co', termDays: 30, defaultSupplierWarrantyDays: 90, isTaxFiler: true }),
      createCustomer(appDb, { organizationId: tenantA.org.id, businessName: 'Walk-in', termDays: 0, defaultDiscountPct: 0, isTaxFiler: false }),
    ]);
    const { product } = await createProduct(appDb, {
      organizationId: tenantA.org.id,
      name: '=CMD|calc!A0 Pack',
      productType: 'stock',
      defaultBusinessUnitId: businessUnit.id,
      salePriceMajor: 1500,
      purchaseCostMajor: 800,
      lowStockThreshold: 2,
      trackLots: true,
      trackSerials: false,
      trackShelfExpiry: false,
      warrantyCapPolicy: 'capped_by_supplier',
      supplierWarrantyBufferDays: 0,
    });
    const { warehouse: posWh } = (await (await sendJson(app, 'POST', '/api/inventory/warehouses', {
      code: 'POS2',
      name: 'POS Counter 2',
      warehouseType: 'pos_counter',
    })).json()) as { warehouse: { id: string } };
    const { uom: boxUom } = (await (await sendJson(app, 'POST', '/api/inventory/uoms', { code: 'BOX12', name: 'Box 12' })).json()) as { uom: { id: string } };
    await sendJson(app, 'POST', `/api/inventory/products/${product.id}/uoms`, { uomId: boxUom.id, conversionFactor: 12, salePriceMajor: 17000 });
    await sendJson(app, 'POST', '/api/purchases/bills', {
      supplierId: supplier.id,
      billDate: today,
      lines: [{ productId: product.id, qty: 24, unitCostMajor: 800, taxRatePct: 0 }],
    });

    /* Blocker #6: quarantine warehouse transfer blocked */
    expect((await sendJson(app, 'POST', '/api/inventory/transfers', {
      transferDate: today,
      fromWarehouseId: tenantA.mainWarehouse.id,
      toWarehouseId: tenantA.quarantineWarehouse.id,
      productId: product.id,
      qty: 1,
    })).status).toBe(400);

    /* Blocker #8: valid transfer does not double-count H1 purchasedQty; CSV escapes formula */
    const trfRes = await sendJson(app, 'POST', '/api/inventory/transfers', {
      transferDate: today,
      fromWarehouseId: tenantA.mainWarehouse.id,
      toWarehouseId: posWh.id,
      productId: product.id,
      qty: 1,
      uomId: boxUom.id,
    });
    expect(trfRes.status).toBe(201);
    const h1 = (await (await app.request('/api/tax/iris/annex-h1?fromDate=2020-01-01&toDate=2099-12-31')).json()) as { rows: Array<{ purchasedQty: number }> };
    expect(h1.rows[0]?.purchasedQty).toBe(24);
    const h1Csv = await (await app.request('/api/tax/iris/annex-h1?fromDate=2020-01-01&toDate=2099-12-31&format=csv')).text();
    expect(h1Csv).toContain("'=CMD|calc!A0 Pack");

    /* Blockers #1 & #2: under-tendered POS checkout rolls back SI completely */
    const badPos = await sendJson(app, 'POST', '/api/pos/checkout', {
      customerId: customer.id,
      warehouseId: posWh.id,
      saleDate: today,
      paymentMode: 'cash',
      tenderedMajor: 100,
      lines: [{ productId: product.id, uomId: boxUom.id, qty: 1, taxRatePct: 0 }],
    });
    expect(badPos.status).toBe(400);
    const invCountAfterRollback = await withTenantTx(appDb, tenantA.org.id, async (tx) =>
      (await tx.select().from(salesInvoices).where(eq(salesInvoices.organizationId, tenantA.org.id))).length
    );
    expect(invCountAfterRollback).toBe(0);

    /* Blocker #3: pack UOM bills exact 17000.00 with zero paisa truncation */
    const goodPos = await sendJson(app, 'POST', '/api/pos/checkout', {
      customerId: customer.id,
      warehouseId: posWh.id,
      saleDate: today,
      paymentMode: 'cash',
      tenderedMajor: 20000,
      clientOfflineId: `pack-${suffix}`,
      lines: [{ productId: product.id, uomId: boxUom.id, qty: 1, taxRatePct: 0 }],
    });
    expect(goodPos.status).toBe(201);
    const goodBody = (await goodPos.json()) as { receipt: { total: number; change: number } };
    expect(goodBody.receipt.total).toBe(17000);
    expect(goodBody.receipt.change).toBe(3000);

    /* Blocker #7: FX rejects base currency/equity, handles liability sign + JPY 0dp, supports FXR reversal */
    expect((await sendJson(app, 'POST', '/api/fx/rates', { currencyCode: 'PKR', effectiveDate: today, rateToBase: 1 })).status).toBe(400);
    expect((await sendJson(app, 'POST', '/api/fx/revalue', {
      revaluationDate: today, accountCode: NOMINAL_CODES.GENERAL_RESERVES, currencyCode: 'USD', foreignBalanceMajor: 100, closingRate: 280,
    })).status).toBe(400);
    await sendJson(app, 'POST', '/api/accounting/journals', {
      entryDate: today,
      memo: 'Seed USD 1000 payable @ 275',
      lines: [
        { accountCode: NOMINAL_CODES.OFFICE_MAINTENANCE, debitMajor: 275000 },
        { accountCode: '110101', creditMajor: 275000 },
      ],
    });
    const liabReval = await sendJson(app, 'POST', '/api/fx/revalue', {
      revaluationDate: today, accountCode: '110101', currencyCode: 'USD', foreignBalanceMajor: 1000, closingRate: 280,
    });
    expect(liabReval.status).toBe(201);
    const liabBody = (await liabReval.json()) as { revaluation: { gainLossMinor: string; journalEntryId: string } };
    expect(liabBody.revaluation.gainLossMinor).toBe('-500000');
    expect((await sendJson(app, 'POST', `/api/accounting/journals/${liabBody.revaluation.journalEntryId}/reverse`, {
      reversalDate: today, reason: 'Reverse FXR check',
    })).status).toBe(201);

    /* Blocker #10: rolling_days = 0 locks backdated SI, transfer, and stock adjustment */
    expect((await sendJson(app, 'PATCH', `/api/governance/members/${ownerA}/policy`, { lockMode: 'rolling_days', rollingUnlockDays: 0 })).status).toBe(200);
    expect((await sendJson(app, 'POST', '/api/sales/invoices', {
      customerId: customer.id, invoiceDate: '2025-01-01', lines: [{ productId: product.id, qty: 1, unitPriceMajor: 1500, taxRatePct: 0 }],
    })).status).toBe(400);
    expect((await sendJson(app, 'POST', '/api/inventory/transfers', {
      transferDate: '2025-01-01', fromWarehouseId: tenantA.mainWarehouse.id, toWarehouseId: posWh.id, productId: product.id, qty: 1,
    })).status).toBe(400);
    expect((await sendJson(app, 'POST', '/api/inventory/adjustments', {
      direction: 'in', date: '2025-01-01', productId: product.id, qty: 1, unitCostMajor: 800,
    })).status).toBe(400);
    actorId = ownerA;
  });
});
