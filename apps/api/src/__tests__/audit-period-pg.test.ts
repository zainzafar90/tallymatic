import { describe, expect, it } from 'vitest';
import { auditLogs, withTenantTx } from '@tezaccount/db';
import { executeReportEngine } from '../modules/reports/report-runner.service.js';
import { db, shop } from './workflow-shop.fixture.js';

describe.skipIf(!process.env.RUN_PG_TESTS)('Audit report coverage', () => {
  it('lists only this Organization’s policies and separates member access from audit access', async () => {
    const { orgId, request } = await shop();

    await shop();
    await request('platform/plan', { planCode: 'executive', billingCycle: 'monthly' });

    const params = { organizationId: orgId, engineId: 'governance_audit', presetName: 'organization_users',
      basis: 'accrual', dataset: 'sales', actorRole: 'manager' } as const;
    const allowed = { ...params, actorPermissions: { user_policies: ['view'] }, hideCostAndMargin: true };
    const directory = await executeReportEngine(db, allowed);

    expect(directory.rows).toHaveLength(1);
    const member = directory.rows[0];
    const memberName = String(member?.name).toUpperCase();
    const salePriceMode = member?.fixedSaleRate === 'Yes' ? 'fixed' : 'editable';

    expect((await executeReportEngine(db, { ...allowed, memberName, salePriceMode })).rows).toEqual(directory.rows);
    expect((await executeReportEngine(db, { ...allowed, memberName: '%_' })).rows).toEqual([]);
    expect((await executeReportEngine(db, { ...allowed, salePriceMode: salePriceMode === 'fixed' ? 'editable' : 'fixed' })).rows).toEqual([]);
    expect(Object.keys(directory.rows[0] ?? {})).toEqual(['name', 'role', 'admin', 'fixedSaleRate', 'fixedDiscount']);
    await expect(executeReportEngine(db, { ...allowed, presetName: 'audit_log' })).rejects.toThrow(/audit_log/);
    await expect(executeReportEngine(db, { ...params, actorPermissions: { audit_log: ['view'] } })).rejects.toThrow(/user_policies/);
  });

  it('uses the local posting day, tenant and every matching row past the first 200', async () => {
    const { request, orgId } = await shop();
    const other = await shop();

    await request('platform/plan', { planCode: 'executive', billingCycle: 'monthly' });

    const make = (organizationId: string, timestamp: string) => ({
      organizationId, createdAt: new Date(timestamp), eventType: 'post', entityType: 'journal_entry',
    });
    const midnight = '2025-06-04T19:00:00.000Z';

    await withTenantTx(db, other.orgId, tx => tx.insert(auditLogs).values(make(other.orgId, midnight)));
    await withTenantTx(db, orgId, tx => tx.insert(auditLogs).values([
      make(orgId, '2025-06-04T18:59:59.999Z'), make(orgId, '2025-06-05T19:00:00.000Z'),
      ...Array.from({ length: 201 }, () => make(orgId, midnight)), make(orgId, '2025-06-05T18:59:59.999Z'),
    ]));

    const input = { engineId: 'governance_audit', fromDate: '2025-06-05', toDate: '2025-06-05' };
    const res = await request('reports/run', input);

    expect(res.status, await res.clone().text()).toBe(200);

    const { report } = await res.json() as { report: { rows: { timestamp: string }[] } };

    expect(report.rows).toHaveLength(202);
    expect(report.rows[0]?.timestamp).toBe('2025-06-05T18:59:59.999Z');
    expect(report.rows.at(-1)?.timestamp).toBe(midnight);

    const csv = await request('reports/export', { ...input, format: 'csv' });

    expect((await csv.text()).trim().split('\r\n')).toHaveLength(203);
  });
});
