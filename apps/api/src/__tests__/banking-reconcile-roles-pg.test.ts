import { describe, expect, it } from 'vitest';
import { createDb } from '@tallymatic/db';
import { createApp } from '../app.js';
import { todayIsoDate } from '../infra/tenant-context.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tallymatic_admin@127.0.0.1:5435/tallymatic';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tallymatic_app:tallymatic_app_dev@127.0.0.1:5435/tallymatic';

function send(app: ReturnType<typeof createApp>, method: 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, body?: unknown, idem?: string) {
  const headers: Record<string, string> = {};

  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  if (idem) {
    headers['Idempotency-Key'] = idem;
  }

  return app.request(path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Bank Reconciliation, Ledger, Members, Roles, Tasks & Guardrails', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('reconciles bank statements, enforces clerk billing guardrails, and serves clerk Task Center', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const { org } = await bootstrapTenantOrg(adminDb, { name: `Bank Role Shop ${suffix}`, slug: `br-${suffix}` });
    const ownerId = await ensureOrgOwnerUser(adminDb, org.id, `br-owner-${suffix}@tallymatic.pk`);
    let actorId = ownerId;
    let role: 'owner' | 'clerk' = 'owner';
    const app = createApp({
      db: appDb,
      adminDb,
      resolveSession: async () => ({
        organizationId: org.id, actorId, actorRole: role, canOverrideWarranty: role === 'owner', isOrgAdmin: role === 'owner',
      }),
    });

    /* Seed bank activity via Other Receipt ER on bank 230902 */
    const ovBefore = (await (await app.request('/api/banking/overview')).json()) as {
      bankAccounts: Array<{ id: string; code: string }>;
    };
    const bank2 = ovBefore.bankAccounts.find((b) => b.code === '230902');

    expect(bank2).toBeDefined();
    const bankId = bank2?.id ?? '';

    const erRes = await send(app, 'POST', '/api/banking/vouchers', {
      docType: 'ER', voucherDate: today, amountMajor: '15000', bankAccountCode: '230902',
      offsetAccountCode: '410101', memo: 'Scrap sale receipt',
    }, `er-${suffix}`);

    expect(erRes.status, await erRes.clone().text()).toBe(201);

    /* Verify bank activity feed and per-account ledger */
    const actRes = await app.request('/api/banking/activity');

    expect(actRes.status).toBe(200);
    const actData = (await actRes.json()) as { rows: Array<{ voucherType: string; moneyIn: number }> };

    expect(actData.rows.some((r) => r.voucherType === 'ER' && r.moneyIn === 15000)).toBe(true);

    const ledgerRes = await app.request(`/api/banking/accounts/${bankId}/ledger`);

    expect(ledgerRes.status).toBe(200);
    const ledger = (await ledgerRes.json()) as { closingBalance: number; rows: Array<{ moneyIn: number }> };

    expect(ledger.closingBalance).toBe(15000);
    expect(ledger.rows.some((r) => r.moneyIn === 15000)).toBe(true);

    /* Reconcile cleared bank statement line and verify duplicate reconciliation is blocked */
    const wsRes = await app.request(`/api/banking/accounts/${bankId}/reconciliation?statementDate=${today}`);

    expect(wsRes.status).toBe(200);
    const ws = (await wsRes.json()) as { unreconciledLines: Array<{ id: string; voucherType: string }> };

    expect(ws.unreconciledLines.length).toBeGreaterThan(0);
    expect(ws.unreconciledLines.every((l) => l.voucherType.length > 0)).toBe(true);
    const targetLineId = ws.unreconciledLines[0]?.id ?? '';

    const recRes = await send(app, 'POST', '/api/banking/reconciliations', {
      bankAccountId: bankId, statementDate: today, statementBalanceMajor: '15000', reconciledLineIds: [targetLineId],
    }, `rec-${suffix}`);

    expect(recRes.status, await recRes.clone().text()).toBe(201);
    const recData = (await recRes.json()) as { reconciliation: { difference: number; matchedCount: number } };

    expect(recData.reconciliation.difference).toBe(0);
    expect(recData.reconciliation.matchedCount).toBe(1);

    const dupRec = await send(app, 'POST', '/api/banking/reconciliations', {
      bankAccountId: bankId, statementDate: today, statementBalanceMajor: '15000', reconciledLineIds: [targetLineId],
    }, `rec-dup-${suffix}`);

    expect(dupRec.status).toBe(400);

    /* Create custom role, rename it, assign new clerk member with strict billing guardrails */
    const roleRes = await send(app, 'POST', '/api/governance/roles', { name: 'Counter Billing' });

    expect(roleRes.status).toBe(201);
    const gov1 = (await (await app.request('/api/governance/overview')).json()) as {
      roles: Array<{ id: string; name: string }>;
    };
    const customRole = gov1.roles.find((r) => r.name === 'Counter Billing');

    expect(customRole).toBeDefined();
    const roleId = customRole?.id ?? '';

    expect((await send(app, 'PATCH', `/api/governance/roles/${roleId}`, { name: 'Counter Staff' })).status).toBe(200);

    const addMem = await send(app, 'POST', '/api/governance/members', {
      name: 'Bilal Clerk', email: `bilal-${suffix}@tallymatic.pk`, roleId,
      fixedSaleRate: true, fixedDiscount: true, restrictAboveCreditLimit: true, hideCostAndMargin: true,
    });

    expect(addMem.status, await addMem.clone().text()).toBe(201);
    const memBody = (await addMem.json()) as { member: { userId: string } };

    /* Cannot delete role currently assigned to a member */
    expect((await send(app, 'DELETE', `/api/governance/roles/${roleId}`)).status).toBe(409);

    /* Seed business unit, product + stock + customer to verify server-side clerk billing guardrails */
    expect((await send(app, 'POST', '/api/masters/business-units', { code: 'GEN', name: 'General', priorityRank: 1 })).status).toBe(201);
    const sup = (await (await send(app, 'POST', '/api/masters/suppliers', { businessName: 'Guard Sup', termDays: 0 })).json()) as { supplier: { id: string } };
    const cust = (await (await send(app, 'POST', '/api/masters/customers', { businessName: 'Guard Cust', termDays: 0 })).json()) as { customer: { id: string } };
    const prod = (await (await send(app, 'POST', '/api/masters/products', { code: `GRD-${suffix.slice(-4)}`, name: 'Cable', purchaseCostMajor: '500', salePriceMajor: '900' })).json()) as { product: { id: string } };

    expect((await send(app, 'POST', '/api/purchases/bills', {
      supplierId: sup.supplier.id, billDate: today, lines: [{ productId: prod.product.id, qty: 5, unitCostMajor: '500', taxRatePct: 0 }],
    }, `grd-vi-${suffix}`)).status).toBe(201);

    /* Switch active session to the restricted clerk */
    actorId = memBody.member.userId;
    role = 'clerk';

    /* Clerk can load Task Center without 403 and CRUD tasks */
    const tasksRes = await app.request('/api/governance/tasks');

    expect(tasksRes.status).toBe(200);
    const createTask = await send(app, 'POST', '/api/governance/tasks', { title: 'Count cash drawer', assigneeId: actorId, dueDate: today });

    expect(createTask.status).toBe(201);
    const taskId = ((await createTask.json()) as { task: { id: string } }).task.id;

    expect((await send(app, 'PATCH', `/api/governance/tasks/${taskId}`, { status: 'done', title: 'Counted cash drawer' })).status).toBe(200);

    /* Clerk blocked from changing sale price or manual discount, allowed at catalog price */
    expect((await send(app, 'POST', '/api/sales/invoices', {
      customerId: cust.customer.id, invoiceDate: today, lines: [{ productId: prod.product.id, qty: 1, unitPriceMajor: '800', taxRatePct: 0 }],
    })).status).toBe(403);
    expect((await send(app, 'POST', '/api/sales/invoices', {
      customerId: cust.customer.id, invoiceDate: today, lines: [{ productId: prod.product.id, qty: 1, discountPct: 5, taxRatePct: 0 }],
    })).status).toBe(403);
    expect((await send(app, 'POST', '/api/sales/invoices', {
      customerId: cust.customer.id, invoiceDate: today, lines: [{ productId: prod.product.id, qty: 1, taxRatePct: 0 }],
    }, `grd-ok-${suffix}`)).status).toBe(201);

    /* Owner can delete task and query filtered audit logs */
    actorId = ownerId;
    role = 'owner';
    expect((await send(app, 'DELETE', `/api/governance/tasks/${taskId}`)).status).toBe(200);
    const logsRes = await app.request('/api/governance/audit-logs?entityType=bank_reconciliation');

    expect(logsRes.status).toBe(200);
    const logs = (await logsRes.json()) as { rows: Array<{ entityType: string }> };

    expect(logs.rows.some((r) => r.entityType === 'bank_reconciliation')).toBe(true);
  });
});
