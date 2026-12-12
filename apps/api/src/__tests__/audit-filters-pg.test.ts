import { describe, expect, it } from 'vitest';
import { auditLogs, createDb, orgMemberPolicies, withTenantTx } from '@tezaccount/db';
import { createApp } from '../app.js';
import { loadApiConfig } from '../config/env.js';
import { db, shop } from './workflow-shop.fixture.js';

describe.skipIf(!process.env.RUN_PG_TESTS)('Activity History and Log List', () => {
  it('scopes actions and users and applies identical inclusive Karachi days, including export', async () => {
    const { orgId, request } = await shop();
    const other = await shop();

    await request('platform/plan', { planCode: 'executive', billingCycle: 'monthly' });
    await withTenantTx(db, other.orgId, tx => tx.insert(auditLogs).values({
      organizationId: other.orgId, eventType: 'foreign_action', entityType: 'task',
    }));

    const user = await withTenantTx(db, orgId, async tx => {
      const [member] = await tx.select().from(orgMemberPolicies);
      const event = { organizationId: orgId, eventType: 'print_requested', entityType: 'cheque', actorId: member?.userId };
      const createdAt = new Date('2025-06-04T19:00:00Z');

      await tx.insert(auditLogs).values([
        { ...event, createdAt: new Date('2025-06-04T18:59:59.999Z') },
        { ...event, createdAt },
        { ...event, createdAt: new Date('2025-06-05T18:59:59.999Z') },
        { ...event, createdAt: new Date('2025-06-05T19:00:00Z') },
        { ...event, createdAt, actorId: null },
        { ...event, createdAt, eventType: 'void' },
      ]);

      return member?.userId ?? '';
    });
    const options = await (await request('governance/audit-options')).json() as { types: string[]; users: { id: string }[] };

    expect(options.types).toContain('print_requested');
    expect(options.types).not.toContain('foreign_action');
    expect(options.users.map(u => u.id)).toEqual(expect.arrayContaining(['system', user]));

    const dates = { fromDate: '2025-06-05', toDate: '2025-06-05' };
    const settings = (id: string) => request('governance/audit-logs?' + new URLSearchParams({
      ...dates, eventType: 'print_requested', auditUserId: id,
    }));
    const list = await (await settings(user)).json() as { total: number; rows: { createdAt: string }[] };

    expect(list.total).toBe(2);
    expect(await (await settings('system')).json()).toMatchObject({ total: 1 });
    expect((await settings('bad')).status).toBe(400);
    expect((await request('governance/audit-logs?fromDate=2025-06-06&toDate=2025-06-05')).status).toBe(400);

    const input = { engineId: 'governance_audit', auditType: 'print_requested', auditUserId: user, ...dates };
    const res = await request('reports/run', input);

    expect(res.status, await res.clone().text()).toBe(200);

    const { report } = await res.json() as { report: { rows: { timestamp: string; date: string }[] } };

    expect(report.rows.map(r => r.timestamp)).toEqual(list.rows.map(r => r.createdAt));
    expect(report.rows.map(r => r.date)).toEqual([dates.fromDate, dates.fromDate]);
    expect(await (await request('reports/run', { ...input, auditUserId: 'system' })).json())
      .toMatchObject({ report: { rows: [{ actor: 'system' }] } });
    expect(await (await request('reports/run', { ...input, auditEntityType: 'invoice' })).json())
      .toMatchObject({ report: { rows: [] } });
    expect((await request('reports/run', { ...input, presetName: 'organization_users' })).status).toBe(400);
    expect((await request('reports/run', { engineId: 'inventory_valuation', auditType: 'post' })).status).toBe(400);
    expect((await request('reports/run', { ...input, auditUserId: 'bad' })).status).toBe(400);

    const csv = await (await request('reports/export', { ...input, format: 'csv' })).text();

    expect(csv.trim().split('\r\n')).toHaveLength(3);
    expect(csv).toContain(user);
    expect(csv).not.toContain('void');
  });

  it('guards filter options and logs with the same access and cost visibility checks', async () => {
    const { orgId } = await shop();

    for (const hideCostAndMargin of [true, false]) {
      const app = createApp({
        db, adminDb: createDb(loadApiConfig().databaseAdminUrl), nodeEnv: 'test',
        resolveSession: async () => ({
          organizationId: orgId, actorId: crypto.randomUUID(), actorRole: 'viewer', canOverrideWarranty: false,
          permissions: { audit_log: hideCostAndMargin ? ['view'] : [] }, hideCostAndMargin,
        }),
      });

      for (const path of ['audit-options', 'audit-logs']) {
        expect((await app.request('/api/governance/' + path)).status).toBe(403);
      }
    }
  });
});
