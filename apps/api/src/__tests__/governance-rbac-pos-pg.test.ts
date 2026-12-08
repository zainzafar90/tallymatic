import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createDb } from '@tallymatic/db';
import { createApp } from '../app.js';
import { todayIsoDate } from '../infra/tenant-context.js';
import { getAccountingStatements } from '../modules/ledger/accounting.query.js';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { createBusinessUnit } from '../modules/masters/business-unit-masters.service.js';
import { createCustomer } from '../modules/masters/customer-masters.service.js';
import { createProduct } from '../modules/masters/product-masters.service.js';
import { createSupplier } from '../modules/masters/supplier-masters.service.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tallymatic_admin@127.0.0.1:5435/tallymatic';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tallymatic_app:tallymatic_app_dev@127.0.0.1:5435/tallymatic';

function sendJson(app: ReturnType<typeof createApp>, method: string, path: string, body: unknown) {
  return app.request(path, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Dynamic 124-Scope RBAC, Lock Policies, Approvals, Tasks & Offline POS', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('enforces per-user lock dates, manages 124-scope RBAC/approvals/tasks, and replays offline POS checkout idempotently', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const tenant = await bootstrapTenantOrg(adminDb, { name: `GovPos ${suffix}`, slug: `gp-${suffix}` });
    const ownerId = await ensureOrgOwnerUser(adminDb, tenant.org.id, `gp-${suffix}@tallymatic.pk`);
    const managerId = await ensureOrgOwnerUser(adminDb, tenant.org.id, `gp-mgr-${suffix}@tallymatic.pk`);
    let activeActorId = ownerId;
    const app = createApp({
      db: appDb,
      adminDb,
      resolveSession: async () => ({
        organizationId: tenant.org.id,
        actorId: activeActorId,
        actorRole: 'owner',
        canOverrideWarranty: true,
        isOrgAdmin: true,
      }),
    });

    /* 124-scope RBAC matrix + custom role + permissions */
    const gov = (await (await app.request('/api/governance/overview')).json()) as {
      permissionScopeCount: number;
    };
    expect(gov.permissionScopeCount).toBe(124);

    const roleRes = await sendJson(app, 'POST', '/api/governance/roles', {
      name: 'Senior Cashier',
      description: 'Counter POS and stock lookup',
    });
    expect(roleRes.status).toBe(201);
    const { role } = (await roleRes.json()) as { role: { id: string } };
    expect(
      (await sendJson(app, 'PUT', `/api/governance/roles/${role.id}/permissions`, {
        permissions: [{ permissionGroup: 'sales', resourceKey: 'pos_counter', actions: ['view', 'add', 'print'] }],
      })).status
    ).toBe(200);

    /* Per-user lock date policy blocks backdated posting immediately */
    expect(
      (await sendJson(app, 'PATCH', `/api/governance/members/${ownerId}/policy`, {
        lockMode: 'fixed_date',
        fixedLockDate: '2026-06-30',
        hideCostAndMargin: false,
      })).status
    ).toBe(200);

    const lockedJvRes = await sendJson(app, 'POST', '/api/accounting/journals', {
      entryDate: '2026-06-15',
      memo: 'Locked period attempt',
      lines: [
        { accountCode: NOMINAL_CODES.OFFICE_MAINTENANCE, debitMajor: 100 },
        { accountCode: NOMINAL_CODES.CASH_ON_HAND, creditMajor: 100 },
      ],
    });
    expect(lockedJvRes.status).toBe(400);

    /* Approvals: no self-approval; second approver succeeds */
    const apprRes = await sendJson(app, 'POST', '/api/governance/approvals', {
      entityType: 'purchase_order',
      entityId: randomUUID(),
      notes: 'Approve high-value stock order',
    });
    expect(apprRes.status).toBe(201);
    const { approval } = (await apprRes.json()) as { approval: { id: string } };
    expect((await sendJson(app, 'POST', `/api/governance/approvals/${approval.id}/decide`, { decision: 'approved' })).status).toBe(403);
    activeActorId = managerId;
    expect((await sendJson(app, 'POST', `/api/governance/approvals/${approval.id}/decide`, { decision: 'approved' })).status).toBe(200);
    expect((await sendJson(app, 'POST', `/api/governance/approvals/${approval.id}/decide`, { decision: 'rejected' })).status).toBe(409);
    activeActorId = ownerId;

    /* Task Center: open -> done */
    const taskRes = await sendJson(app, 'POST', '/api/governance/tasks', {
      title: 'File monthly IRIS Annex H1',
      dueDate: today,
    });
    expect(taskRes.status).toBe(201);
    const { task } = (await taskRes.json()) as { task: { id: string } };
    expect((await sendJson(app, 'PATCH', `/api/governance/tasks/${task.id}`, { status: 'done' })).status).toBe(200);

    /* Offline-capable POS checkout + idempotent replay */
    const [{ businessUnit }, { supplier }, { customer }] = await Promise.all([
      createBusinessUnit(appDb, { organizationId: tenant.org.id, code: 'POS', name: 'Counter', colorHex: '#0F766E', priorityRank: 1, isDefault: true }),
      createSupplier(appDb, { organizationId: tenant.org.id, businessName: 'Wholesale Hub', termDays: 30, defaultSupplierWarrantyDays: 90, isTaxFiler: true }),
      createCustomer(appDb, { organizationId: tenant.org.id, businessName: 'Walk-in Cash Counter', termDays: 0, defaultDiscountPct: 0, isTaxFiler: false }),
    ]);
    const { product } = await createProduct(appDb, {
      organizationId: tenant.org.id,
      name: 'USB-C Cable 2m',
      productType: 'stock',
      defaultBusinessUnitId: businessUnit.id,
      salePriceMajor: 750,
      purchaseCostMajor: 350,
      lowStockThreshold: 5,
      trackLots: true,
      trackSerials: false,
      trackShelfExpiry: false,
      warrantyCapPolicy: 'capped_by_supplier',
      supplierWarrantyBufferDays: 0,
    });
    expect(
      (await sendJson(app, 'POST', '/api/purchases/bills', {
        supplierId: supplier.id,
        billDate: today,
        lines: [{ productId: product.id, qty: 10, unitCostMajor: 350, taxRatePct: 0 }],
      })).status
    ).toBe(201);

    const offlineKey = `pos-offline-${suffix}`;
    const posPayload = {
      customerId: customer.id,
      saleDate: today,
      paymentMode: 'cash',
      bankAccountCode: NOMINAL_CODES.CASH_ON_HAND,
      tenderedMajor: 2000,
      clientOfflineId: offlineKey,
      lines: [{ productId: product.id, qty: 2, unitPriceMajor: 750, taxRatePct: 0 }],
    };
    const pos1 = await sendJson(app, 'POST', '/api/pos/checkout', posPayload);
    expect(pos1.status).toBe(201);
    const body1 = (await pos1.json()) as {
      replayed: boolean;
      receipt: { invoiceNumber: string; receiptVoucherNo: string; total: number; change: number };
    };
    expect(body1.replayed).toBe(false);
    expect(body1.receipt.total).toBe(1500);
    expect(body1.receipt.change).toBe(500);

    const pos2 = await sendJson(app, 'POST', '/api/pos/checkout', posPayload);
    expect(pos2.status).toBe(201);
    const body2 = (await pos2.json()) as { replayed: boolean; receipt: { invoiceNumber: string; receiptVoucherNo: string } };
    expect(body2.replayed).toBe(true);
    expect(body2.receipt.invoiceNumber).toBe(body1.receipt.invoiceNumber);
    expect(body2.receipt.receiptVoucherNo).toBe(body1.receipt.receiptVoucherNo);

    /* Flat PKR counter discount + percentage discount + over-subtotal guard */
    const posFlat = await sendJson(app, 'POST', '/api/pos/checkout', {
      customerId: customer.id,
      saleDate: today,
      paymentMode: 'cash',
      bankAccountCode: NOMINAL_CODES.CASH_ON_HAND,
      discountType: 'amount',
      discountValue: 150,
      clientOfflineId: `pos-flat-${suffix}`,
      lines: [{ productId: product.id, qty: 2, taxRatePct: 0 }],
    });
    expect(posFlat.status).toBe(201);
    const flatBody = (await posFlat.json()) as { receipt: { subtotal: number; discount: number; total: number } };
    expect(flatBody.receipt.subtotal).toBe(1500);
    expect(flatBody.receipt.discount).toBe(150);
    expect(flatBody.receipt.total).toBe(1350);

    const posTooHigh = await sendJson(app, 'POST', '/api/pos/checkout', {
      customerId: customer.id,
      saleDate: today,
      paymentMode: 'cash',
      bankAccountCode: NOMINAL_CODES.CASH_ON_HAND,
      discountType: 'amount',
      discountValue: 2000,
      clientOfflineId: `pos-bad-${suffix}`,
      lines: [{ productId: product.id, qty: 1, taxRatePct: 0 }],
    });
    expect(posTooHigh.status).toBe(400);

    const stmts = await getAccountingStatements(appDb, tenant.org.id, 'accrual');
    expect(stmts.trialBalance.isBalanced).toBe(true);
  });
});
