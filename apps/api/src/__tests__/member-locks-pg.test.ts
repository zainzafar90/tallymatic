import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { auditLogs, createDb, orgMemberPolicies, withTenantTx } from '@tezaccount/db';
import type { MemberLockRecord, SetMemberLocks } from '@tezaccount/shared';
import { createApp } from '../app.js';
import { loadApiConfig } from '../config/env.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';

describe.skipIf(!process.env.RUN_PG_TESTS)('Member Lock Dates', () => {
  const config = loadApiConfig();
  const adminDb = createDb(config.databaseAdminUrl);
  const db = createDb(config.databaseUrl);
  const path = '/api/governance/members/lock-dates';
  const fixed = { lockMode: 'fixed_date', fixedLockDate: '2026-06-30' };
  const todayOnly = { lockMode: 'rolling_days', rollingUnlockDays: 0 };
  const unlock = { lockMode: 'none' };

  async function shop() {
    const slug = 'locks-' + crypto.randomUUID().slice(0, 12);
    const { org } = await bootstrapTenantOrg(adminDb, { name: 'Settings', slug });
    const owner = await ensureOrgOwnerUser(adminDb, org.id, slug + '@example.test');
    const second = await ensureOrgOwnerUser(adminDb, org.id, slug + '-second@example.test');
    const connect = (isOrgAdmin: boolean, hideCostAndMargin = false) => createApp({
      db, adminDb, resolveSession: async () => ({
        organizationId: org.id, actorId: owner, actorRole: isOrgAdmin ? 'owner' : 'manager',
        isOrgAdmin, canOverrideWarranty: false, hideCostAndMargin,
      }),
    });
    const app = connect(true);
    const read = () => withTenantTx(db, org.id, tx => tx.select({
      policyId: orgMemberPolicies.id, lockMode: orgMemberPolicies.lockMode,
      fixedLockDate: orgMemberPolicies.fixedLockDate, rollingUnlockDays: orgMemberPolicies.rollingUnlockDays,
    }).from(orgMemberPolicies).where(eq(orgMemberPolicies.organizationId, org.id)).orderBy(orgMemberPolicies.id));
    const members = await read() as SetMemberLocks['members'];

    expect(members).toHaveLength(2);

    return { org, owner, second, app, members, read, connect };
  }

  function patch(app: ReturnType<typeof createApp>, data: unknown, endpoint = path) {
    return app.request(endpoint, {
      method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data),
    });
  }

  async function history(app: ReturnType<typeof createApp>, params = '') {
    const response = await app.request(path + params);

    expect(response.status).toBe(200);

    return await response.json() as { rows: MemberLockRecord[]; total: number };
  }

  it('updates just locks, audits changed members, replays safely and preserves zero days', async () => {
    const { app, owner, members, org, read } = await shop();
    const endpoint = '/api/governance/members/' + owner + '/policy';

    expect((await patch(app, { fixedSaleRate: true }, endpoint)).status).toBe(200);
    expect((await history(app)).total).toBe(0);
    expect(await (await patch(app, { members, rule: fixed })).json()).toEqual({ changed: 2 });
    expect(await (await patch(app, { members, rule: fixed })).json()).toEqual({ changed: 0 });
    expect((await history(app)).total).toBe(2);

    const after = await read();
    const first = members[0];
    const scoped = await history(app, '?policyId=' + first?.policyId);

    expect(scoped.total).toBe(1);
    expect(scoped.rows[0]).toMatchObject({ actorId: owner, before: unlock, after: fixed, snapshot: false });
    expect(await (await patch(app, { members: after, rule: todayOnly })).json()).toEqual({ changed: 2 });

    const current = await read();

    expect(current.every(row => row.rollingUnlockDays === 0 && row.lockMode === 'rolling_days' && !row.fixedLockDate)).toBe(true);
    expect((await patch(app, { ...unlock, expectedLock: members[0] }, endpoint)).status).toBe(409);
    expect(await (await patch(app, { members: current, rule: unlock })).json()).toEqual({ changed: 2 });
    expect(await read()).toEqual(members);
    expect((await history(app, '?offset=1')).rows).toHaveLength(5);

    const [policy] = await withTenantTx(db, org.id, tx => tx.select().from(orgMemberPolicies).where(and(
      eq(orgMemberPolicies.organizationId, org.id), eq(orgMemberPolicies.userId, owner)
    )));

    expect(policy).toMatchObject({ isOrgAdmin: true, fixedSaleRate: true, status: 'active' });
  });

  it('rejects mixed Organizations, non-admins, suspended members and conflicting inputs atomically', async () => {
    const { app, connect, members, org, read, second } = await shop();
    const other = await shop();
    const manager = connect(false);

    expect((await patch(manager, { members, rule: fixed })).status).toBe(403);
    expect((await manager.request(path)).status).toBe(403);
    expect((await connect(true, true).request(path)).status).toBe(403);
    expect((await patch(app, { members: [...members, other.members[0]], rule: fixed })).status).toBe(404);

    for (const rule of [
      { ...fixed, fixedLockDate: '2026-02-30' }, { ...unlock, rollingUnlockDays: 1 },
      { ...todayOnly, rollingUnlockDays: -1 }, { ...todayOnly, rollingUnlockDays: 3651 },
    ]) {
      expect((await patch(app, { members, rule })).status).toBe(400);
    }

    for (const selected of [[], [...members, members[0]]]) {
      expect((await patch(app, { members: selected, rule: fixed })).status).toBe(400);
    }

    await withTenantTx(db, org.id, tx => tx.update(orgMemberPolicies).set({ status: 'inactive' }).where(and(
      eq(orgMemberPolicies.organizationId, org.id), eq(orgMemberPolicies.userId, second)
    )));
    expect((await patch(app, { members, rule: fixed })).status).toBe(404);
    expect(await read()).toEqual(members);
    expect((await history(app)).total).toBe(0);
  });

  it('serializes opposing edits and never leaves a partial change or speculative history', async () => {
    const { app, members, read, org } = await shop();
    const responses = await Promise.all([
      patch(app, { members, rule: fixed }),
      patch(app, { members: [...members].reverse(), rule: todayOnly }),
    ]);

    expect(responses.map(r => r.status).sort()).toEqual([200, 409]);

    const after = await read();

    expect(after[0]?.lockMode).toBe(after[1]?.lockMode);
    expect((await patch(app, { members: [after[0], members[1]], rule: unlock })).status).toBe(409);
    expect(await read()).toEqual(after);
    expect((await history(app)).total).toBe(2);
    await withTenantTx(db, org.id, tx => tx.insert(auditLogs).values({
      organizationId: org.id, eventType: 'update', entityType: 'org_member_policy',
      entityId: members[0]?.policyId, diffJson: { ...members[0], unrelated: 'Excluded' },
    }));

    const changes = await history(app);

    expect(changes.rows.some(row => row.snapshot && row.before === null)).toBe(true);
    expect(JSON.stringify(changes)).not.toContain('Excluded');
    expect((await history((await shop()).app)).total).toBe(0);
  });
});
