import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import { createDb, orgMemberPolicies, rolePermissions, roles, users, withTenantTx } from '@tezaccount/db';
import { getDefaultRolePermissions } from '@tezaccount/shared';
import { createApp } from '../app.js';
import type { AuthenticatedContext } from '../infra/tenant-context.js';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';
import { resolveActiveMembershipTx } from '../modules/tenant/session-membership.helper.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tezaccount_admin@127.0.0.1:5435/tezaccount';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tezaccount_app:tezaccount_app_dev@127.0.0.1:5435/tezaccount';

function permMap(roleName: string): Record<string, string[]> {
  return Object.fromEntries(getDefaultRolePermissions(roleName).map((p) => [p.resourceKey, p.actions]));
}

function reqJson(app: ReturnType<typeof createApp>, method: 'POST' | 'PATCH', path: string, body: unknown, key?: string) {
  return app.request(path, {
    method,
    headers: { 'content-type': 'application/json', ...(key ? { 'Idempotency-Key': key } : {}) },
    body: JSON.stringify(body),
  });
}

describe.skipIf(!process.env.RUN_PG_TESTS)('RBAC partial-grant section filtering, token centralization, and hidden-cost writers (PG 17)', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('enforces lookup/section filtering, per-docType sales auth, centralized tokens, legacy Viewer migration, hidden-cost PO/VI/VP/VC blocks, and task_assign POST/PATCH', async () => {
    const sfx = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const tenant = await bootstrapTenantOrg(adminDb, { name: `RbacPart ${sfx}`, slug: `rbac-part-${sfx}` });
    const orgId = tenant.org.id;
    const ownerId = await ensureOrgOwnerUser(adminDb, orgId, `own-${sfx}@test.local`);
    const [staffRow] = await adminDb.insert(users).values({ email: `stf-${sfx}@test.local`, name: 'Staff' }).returning({ id: users.id });
    const staffId = staffRow?.id ?? ownerId;

    await withTenantTx(adminDb, orgId, async (tx) => {
      const [viewerRole] = await tx.select({ id: roles.id }).from(roles).where(and(eq(roles.organizationId, orgId), eq(roles.name, 'Viewer / Auditor'))).limit(1);

      if (viewerRole) {
        await tx.insert(orgMemberPolicies).values({ organizationId: orgId, userId: staffId, roleId: viewerRole.id, isOrgAdmin: false, status: 'active' });
      }
    });

    let session: AuthenticatedContext = {
      organizationId: orgId, actorId: ownerId, actorRole: 'owner', canOverrideWarranty: true, isOrgAdmin: true,
    };
    const app = createApp({ db: appDb, adminDb, nodeEnv: 'test', resolveSession: async () => session });

    const buId = ((await (await reqJson(app, 'POST', '/api/masters/business-units', { code: 'OPS', name: 'Ops', priorityRank: 1 })).json()) as { businessUnit: { id: string } }).businessUnit.id;
    const supId = ((await (await reqJson(app, 'POST', '/api/masters/suppliers', { accountNumber: 'SUP-P1', businessName: 'Parts Co', termDays: 30 })).json()) as { supplier: { id: string } }).supplier.id;
    const custId = ((await (await reqJson(app, 'POST', '/api/masters/customers', { accountNumber: 'CUS-P1', businessName: 'City Shop', termDays: 30, portalEnabled: true })).json()) as { customer: { id: string } }).customer.id;
    const prodId = ((await (await reqJson(app, 'POST', '/api/masters/products', { code: 'SKU-P1', name: 'Board', productType: 'stock', defaultBusinessUnitId: buId, purchaseCostMajor: '5000', salePriceMajor: '7500' })).json()) as { product: { id: string } }).product.id;

    expect((await reqJson(app, 'POST', '/api/purchases/orders', { supplierId: supId, orderDate: '2026-01-05', lines: [{ productId: prodId, qty: 10, unitCostMajor: '5000' }] }, `po-${sfx}`)).status).toBe(201);
    const viId = ((await (await reqJson(app, 'POST', '/api/purchases/bills', { supplierId: supId, billDate: '2026-01-06', lines: [{ productId: prodId, qty: 10, unitCostMajor: '5000', taxRatePct: 0 }] }, `vi-${sfx}`)).json()) as { bill: { id: string } }).bill.id;
    const vcRes = await reqJson(app, 'POST', '/api/purchases/credits', { supplierId: supId, creditDate: '2026-01-07', productId: prodId, qty: 1, reason: 'Damaged unit' }, `vc-${sfx}`);

    expect(vcRes.status, await vcRes.clone().text()).toBe(201);
    const vcId = ((await vcRes.json()) as { credit: { id: string } }).credit.id;
    expect((await reqJson(app, 'POST', '/api/projects-budgets/projects', { code: 'PRJ-1', name: 'Secret Project' })).status).toBe(201);
    const sqId = ((await (await reqJson(app, 'POST', '/api/sales/pipeline', { docType: 'SQ', customerId: custId, docDate: '2026-01-08', dueDate: '2026-01-20', lines: [{ productId: prodId, qty: 1, unitPriceMajor: '7500', taxRatePct: 0 }] }, `sq-${sfx}`)).json()) as { document: { id: string } }).document.id;
    const siId = ((await (await reqJson(app, 'POST', '/api/sales/invoices', { customerId: custId, invoiceDate: '2026-01-10', lines: [{ productId: prodId, qty: 2, unitPriceMajor: '7500', taxRatePct: 0 }] }, `si-${sfx}`)).json()) as { invoiceId: string }).invoiceId;
    const scRes = await reqJson(app, 'POST', '/api/sales/credits', { invoiceId: siId, creditDate: '2026-01-11', lines: [{ productId: prodId, qty: 1 }] }, `sc-${sfx}`);

    expect(scRes.status, await scRes.clone().text()).toBe(201);
    const scId = ((await scRes.json()) as { credit: { id: string } }).credit.id;
    const faId = ((await (await reqJson(app, 'POST', '/api/fixed-assets', { assetCode: `FA-${sfx.slice(-4)}`, name: 'Oscilloscope', acquisitionDate: '2026-01-01', costMajor: '120000', salvageMajor: '0', usefulLifeMonths: 12, depreciationMethod: 'slm', fundingAccountCode: NOMINAL_CODES.CURRENT_BANK, capitalizeInLedger: true }, `fa-${sfx}`)).json()) as { asset: { id: string } }).asset.id;

    expect((await reqJson(app, 'POST', '/api/fixed-assets/depreciation/run', { periodYm: '2026-01', runDate: '2026-01-31', fixedAssetId: faId })).status).toBe(201);

    /* Positive control: Owner DOES see non-empty liveKhataToken */
    const ownerKhata = (await (await app.request('/api/khata/overview?slim=1&limit=10')).json()) as { customers: Array<{ liveKhataToken: string }> };

    expect(ownerKhata.customers.some((c) => c.liveKhataToken.length > 8)).toBe(true);

    /* 1. Aggregate section & lookup filtering: suppliers:view alone returns zero POs/bills/payments/products/units/accounts */
    session = { organizationId: orgId, actorId: staffId, actorRole: 'clerk', canOverrideWarranty: false, isOrgAdmin: false, hideCostAndMargin: false, permissions: { suppliers: ['view'], cost_visibility: ['view'] } };
    const supOnly = (await (await app.request('/api/purchases/overview')).json()) as {
      suppliers: Array<{ balanceDue: number }>; purchaseOrders: unknown[]; bills: unknown[]; payments: unknown[];
      products: unknown[]; businessUnits: unknown[]; bankAccounts: unknown[]; expenseAccounts: unknown[]; fixedAssetAccounts: unknown[];
    };

    expect(supOnly.suppliers.length).toBeGreaterThan(0);
    expect(supOnly.suppliers[0]?.balanceDue).toBe(0);
    expect([supOnly.purchaseOrders, supOnly.bills, supOnly.payments, supOnly.products, supOnly.businessUnits, supOnly.bankAccounts, supOnly.expenseAccounts, supOnly.fixedAssetAccounts].every((a) => a.length === 0)).toBe(true);

    /* /api/masters & /api/masters/search enforce identical resource authorization */
    const supMasters = (await (await app.request('/api/masters')).json()) as {
      suppliers: unknown[]; customers: unknown[]; products: unknown[]; businessUnits: unknown[]; bankAccounts: unknown[]; uoms: unknown[]; categories: unknown[];
    };

    expect(supMasters.suppliers.length).toBeGreaterThan(0);
    expect([supMasters.customers, supMasters.products, supMasters.businessUnits, supMasters.bankAccounts, supMasters.uoms, supMasters.categories].every((a) => a.length === 0)).toBe(true);
    expect((await app.request('/api/masters?entity=customers')).status).toBe(403);
    expect((await app.request('/api/masters?entity=products')).status).toBe(403);
    expect((await app.request('/api/masters/search?type=customers')).status).toBe(403);
    expect((await app.request('/api/masters/search?type=products')).status).toBe(403);
    expect((await app.request('/api/masters/search?type=suppliers')).status).toBe(200);

    /* Purchase bill detail/PDF enforce per-docType VI vs VC */
    session = { ...session, permissions: { supplier_credits: ['view'], cost_visibility: ['view'] } };
    expect((await app.request(`/api/purchases/bills/${vcId}/detail`)).status).toBe(200);
    expect((await app.request(`/api/purchases/bills/${viId}/detail`)).status).toBe(403);
    expect((await app.request(`/api/purchases/bills/${viId}/pdf`)).status).toBe(403);
    session = { ...session, permissions: { supplier_bills: ['view'], cost_visibility: ['view'] } };
    expect((await app.request(`/api/purchases/bills/${viId}/detail`)).status).toBe(200);
    expect((await app.request(`/api/purchases/bills/${vcId}/detail`)).status).toBe(403);
    session = { ...session, permissions: {} };
    expect((await app.request('/api/masters')).status).toBe(403);

    /* roles_rbac:view alone returns zero member policies/emails/approvals/tasks */
    session = { ...session, actorRole: 'manager', permissions: { roles_rbac: ['view'] } };
    const rolesOnly = (await (await app.request('/api/governance/overview')).json()) as { roles: unknown[]; members: unknown[]; approvals: unknown[]; tasks: unknown[] };

    expect(rolesOnly.roles.length).toBeGreaterThan(0);
    expect([rolesOnly.members, rolesOnly.approvals, rolesOnly.tasks].every((a) => a.length === 0)).toBe(true);

    /* depreciation_runs:view alone returns runs with empty assets/projects/banks/branches/units/accounts */
    session = { ...session, permissions: { depreciation_runs: ['view'], cost_visibility: ['view'] } };
    const depOnly = (await (await app.request('/api/fixed-assets/overview')).json()) as {
      assets: unknown[]; depreciationRuns: unknown[]; projects: unknown[]; bankAccounts: unknown[]; branches: unknown[]; businessUnits: unknown[]; assetAccounts: unknown[];
    };

    expect(depOnly.depreciationRuns.length).toBe(1);
    expect([depOnly.assets, depOnly.projects, depOnly.bankAccounts, depOnly.branches, depOnly.businessUnits, depOnly.assetAccounts].every((a) => a.length === 0)).toBe(true);

    /* 2. Sales docType enforcement with positive SC control */
    session = { ...session, actorRole: 'clerk', permissions: { sales_credits: ['view'] } };
    const credReg = (await (await app.request('/api/sales/invoices')).json()) as { invoices: Array<{ id: string; docType: string }> };

    expect(credReg.invoices.length).toBe(1);
    expect(credReg.invoices[0]?.id).toBe(scId);
    expect((await app.request('/api/sales/pipeline')).status).toBe(200);
    expect((await app.request(`/api/sales/invoices/${scId}/detail`)).status).toBe(200);
    expect((await app.request(`/api/sales/invoices/${siId}/detail`)).status).toBe(403);
    expect((await app.request(`/api/sales/invoices/${siId}/pdf`)).status).toBe(403);

    session = { ...session, actorRole: 'manager', permissions: permMap('Store / Inventory Manager') };
    const soList = (await (await app.request('/api/sales/orders')).json()) as { orders: Array<{ id: string }> };

    expect(soList.orders.some((o) => o.id === sqId)).toBe(false);
    expect((await app.request('/api/khata/overview')).status).toBe(403);
    expect((await app.request(`/api/khata/customers/${custId}/timeline`)).status).toBe(403);

    /* 3. Centralized liveKhataToken privacy across quote, masters, search, full+paginated khata, create/replay/update, and legacy Viewer cleanup */
    session = { organizationId: orgId, actorId: staffId, actorRole: 'clerk', canOverrideWarranty: false, isOrgAdmin: false, hideCostAndMargin: true, permissions: permMap('Counter Cashier') };
    const quoteRes = (await (await app.request(`/api/sales/quotes/${sqId}`)).json()) as { customer: { liveKhataToken: string } };
    const mastersRes = (await (await app.request('/api/masters')).json()) as { customers: Array<{ liveKhataToken: string | null }> };
    const searchRes = (await (await app.request('/api/masters/search?type=customers&q=City')).json()) as { items: Array<{ liveKhataToken: string | null }> };
    const khataRes = (await (await app.request('/api/khata/overview')).json()) as { customers: Array<{ liveKhataToken: string }> };
    const khataSlim = (await (await app.request('/api/khata/overview?slim=1&limit=10')).json()) as { customers: Array<{ liveKhataToken: string }> };
    const custBody = { accountNumber: `CC-${sfx.slice(-4)}`, businessName: 'Walkin Co', termDays: 0, portalEnabled: true };
    const createdCust = (await (await reqJson(app, 'POST', '/api/masters/customers', custBody, `cc-${sfx}`)).json()) as { customer: { id: string; liveKhataToken: string | null } };
    const replayCust = (await (await reqJson(app, 'POST', '/api/masters/customers', custBody, `cc-${sfx}`)).json()) as { customer: { liveKhataToken: string | null }; replayed: boolean };
    const updatedCust = (await (await reqJson(app, 'PATCH', `/api/masters/customers/${createdCust.customer.id}`, { businessName: 'Walkin Co 2' })).json()) as { customer: { liveKhataToken: string | null } };

    expect(quoteRes.customer.liveKhataToken).toBe('');
    expect(mastersRes.customers.every((c) => c.liveKhataToken === null)).toBe(true);
    expect(searchRes.items.every((c) => c.liveKhataToken === null)).toBe(true);
    expect(khataRes.customers.every((c) => c.liveKhataToken === '')).toBe(true);
    expect(khataSlim.customers.every((c) => c.liveKhataToken === '')).toBe(true);
    expect(createdCust.customer.liveKhataToken).toBeNull();
    expect(replayCust.replayed).toBe(true);
    expect(replayCust.customer.liveKhataToken).toBeNull();
    expect(updatedCust.customer.liveKhataToken).toBeNull();
    expect((await app.request('/api/masters/search?type=suppliers')).status).toBe(403);

    /* Task assignment requires task_assign:modify on BOTH POST and PATCH */
    expect((await reqJson(app, 'POST', '/api/governance/tasks', { title: 'Cross assign', assigneeId: ownerId, dueDate: '2026-02-01' })).status).toBe(403);
    const selfTask = (await (await reqJson(app, 'POST', '/api/governance/tasks', { title: 'Self task', assigneeId: staffId, dueDate: '2026-02-01' })).json()) as { task: { id: string } };

    expect((await reqJson(app, 'PATCH', `/api/governance/tasks/${selfTask.task.id}`, { assigneeId: ownerId })).status).toBe(403);

    /* Execute actual SQL migration block: strips once, preserves future owner grants */
    const sqlText = readFileSync(resolve(process.cwd(), '../../packages/db/src/sql/rls-and-invariants.sql'), 'utf8');
    const migSql = sqlText.slice(sqlText.indexOf('-- One-time data migrations preserved across schema push'));
    const regrantViewerKhata = () => withTenantTx(adminDb, orgId, async (tx) => {
      const [vr] = await tx.select({ id: roles.id }).from(roles).where(and(eq(roles.organizationId, orgId), eq(roles.name, 'Viewer / Auditor'))).limit(1);

      if (vr) {
        await tx.insert(rolePermissions).values({ organizationId: orgId, roleId: vr.id, permissionGroup: 'sales', resourceKey: 'public_khata', actionsJson: ['view'] });
      }
    });

    await regrantViewerKhata();
    await adminDb.execute(sql`DELETE FROM tezaccount_meta.applied_data_migrations WHERE id = '2026_12_strip_viewer_public_khata'`);
    await adminDb.execute(sql.raw(migSql));
    const resolvedViewer = await resolveActiveMembershipTx(adminDb, staffId, orgId);

    expect(resolvedViewer?.permissions.public_khata).toBeUndefined();
    session = { organizationId: orgId, actorId: staffId, actorRole: 'viewer', canOverrideWarranty: false, isOrgAdmin: false, hideCostAndMargin: true, permissions: resolvedViewer?.permissions ?? {} };
    expect(((await (await app.request(`/api/sales/invoices/${siId}/detail`)).json()) as { customer: { liveKhataToken: string } }).customer.liveKhataToken).toBe('');

    /* Second run with tracker present must keep an intentional owner grant */
    await regrantViewerKhata();
    await adminDb.execute(sql.raw(migSql));
    expect((await resolveActiveMembershipTx(adminDb, staffId, orgId))?.permissions.public_khata).toEqual(['view']);

    /* 4. Hidden-cost purchasing writers blocked on PO (incl. replay), bill, payment, and credit */
    session = {
      organizationId: orgId, actorId: staffId, actorRole: 'clerk', canOverrideWarranty: false, isOrgAdmin: false, hideCostAndMargin: true,
      permissions: { purchase_orders: ['add'], supplier_bills: ['add'], supplier_payments: ['add'], supplier_credits: ['add'] },
    };
    expect((await reqJson(app, 'POST', '/api/purchases/orders', { supplierId: supId, orderDate: '2026-01-12', lines: [{ productId: prodId, qty: 1 }] }, `po-${sfx}`)).status).toBe(403);
    expect((await reqJson(app, 'POST', '/api/purchases/bills', { supplierId: supId, billDate: '2026-01-12', lines: [{ productId: prodId, qty: 1, unitCostMajor: '100', taxRatePct: 0 }] }, `hvi-${sfx}`)).status).toBe(403);
    expect((await reqJson(app, 'POST', '/api/purchases/payments', { supplierId: supId, paymentDate: '2026-01-12', amountMajor: '100', paymentMode: 'cash', bankAccountCode: NOMINAL_CODES.CASH_ON_HAND }, `hvp-${sfx}`)).status).toBe(403);
    expect((await reqJson(app, 'POST', '/api/purchases/credits', { supplierId: supId, creditDate: '2026-01-12', productId: prodId, qty: 1, reason: 'Return' }, `hvc-${sfx}`)).status).toBe(403);
  });
});
