import { describe, expect, it } from 'vitest';
import { createDb, users } from '@tezaccount/db';
import { createApp } from '../app.js';
import { isWriteRouteCovered } from '../infra/route-permissions.middleware.js';
import { bootstrapTenantOrg } from '../modules/tenant/bootstrap-tenant.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tezaccount_admin@127.0.0.1:5435/tezaccount';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tezaccount_app:tezaccount_app_dev@127.0.0.1:5435/tezaccount';
const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function normalizeRoutePath(path: string): string {
  return path
    .replace(/:[^/]+/g, '00000000-0000-0000-0000-000000000001')
    .replace(/\{[^}]+\}/g, '00000000-0000-0000-0000-000000000001');
}

describe('RBAC write-route permission coverage gate', () => {
  it('maps every state-changing /api/* endpoint to WRITE_ROUTE_RULES or an explicit exemption', () => {
    const dummyDb = {} as ReturnType<typeof createDb>;
    const app = createApp({ db: dummyDb, adminDb: dummyDb, nodeEnv: 'test' });
    const uncovered: string[] = [];
    const seen = new Set<string>();

    for (const route of app.routes) {
      const method = route.method.toUpperCase();

      if (!WRITE_METHODS.has(method) || !route.path.startsWith('/api/') || route.path.includes('*')) {
        continue;
      }

      const normalized = normalizeRoutePath(route.path);
      const key = `${method} ${route.path}`;

      if (seen.has(key)) {
        continue;
      }

      seen.add(key);

      if (!isWriteRouteCovered(method, normalized)) {
        uncovered.push(key);
      }
    }

    expect(seen.size).toBeGreaterThan(50);
    expect(uncovered).toEqual([]);
  });
});

describe.skipIf(!process.env.RUN_PG_TESTS)('FX RBAC and cost-hiding enforcement (PG 17)', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('allows non-admin manager with fx_revaluation:add on revalue-month-end and blocks hidden-cost actors on exposures', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const tenant = await bootstrapTenantOrg(adminDb, { name: `RbacFx ${suffix}`, slug: `rbacfx-${suffix}` });
    const orgId = tenant.org.id;
    const [mgrUser] = await adminDb
      .insert(users)
      .values({ email: `mgr-${suffix}@test.local`, name: 'FX Manager' })
      .returning({ id: users.id });
    const managerId = mgrUser?.id ?? orgId;

    const managerApp = createApp({
      db: appDb,
      adminDb,
      nodeEnv: 'test',
      resolveSession: async () => ({
        organizationId: orgId,
        actorId: managerId,
        actorRole: 'manager',
        canOverrideWarranty: false,
        isOrgAdmin: false,
        permissions: { fx_revaluation: ['view', 'add'], bank_accounts: ['view'], cost_visibility: ['view'] },
      }),
    });

    const revalRes = await managerApp.request('/api/fx/revalue-month-end', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `rbac-reval-${suffix}` },
      body: JSON.stringify({ revaluationDate: '2026-03-31', reversalDate: '2026-04-01' }),
    });

    const revalBody = await revalRes.text();

    expect(revalRes.status, revalBody).toBe(201);

    const hiddenCostApp = createApp({
      db: appDb,
      adminDb,
      nodeEnv: 'test',
      resolveSession: async () => ({
        organizationId: orgId,
        actorId: managerId,
        actorRole: 'clerk',
        canOverrideWarranty: false,
        isOrgAdmin: false,
        hideCostAndMargin: true,
        permissions: { currencies_fx: ['view'], fx_revaluation: ['view'] },
      }),
    });

    const expRes = await hiddenCostApp.request('/api/fx/exposures?asOfDate=2026-03-31');

    expect(expRes.status).toBe(403);
    expect(await expRes.text()).toContain('cost policy');

    const quoteMgrApp = createApp({
      db: appDb,
      adminDb,
      nodeEnv: 'test',
      resolveSession: async () => ({
        organizationId: orgId,
        actorId: managerId,
        actorRole: 'manager',
        canOverrideWarranty: false,
        isOrgAdmin: false,
        permissions: { sales_quotations: ['view', 'modify'] },
      }),
    });

    const quoteRes = await quoteMgrApp.request('/api/sales/quotes/00000000-0000-4000-8000-000000000001/reject', { method: 'POST' });

    expect(quoteRes.status).toBe(404);
  });
});
