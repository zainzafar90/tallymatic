import { beforeAll, describe, expect, it } from 'vitest';
import { createDb, recurringExecutions, withTenantTx } from '@tezaccount/db';
import { createApp } from '../app.js';
import { loadApiConfig } from '../config/env.js';
import { todayIsoDate } from '../infra/tenant-context.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';

function shift(days: number) {
  const dt = new Date(todayIsoDate() + 'T00:00:00Z');

  dt.setUTCDate(dt.getUTCDate() + days);

  return dt.toISOString().slice(0, 10);
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Missed Recurrence', () => {
  const config = loadApiConfig();
  const adminDb = createDb(config.databaseAdminUrl);
  const db = createDb(config.databaseUrl);
  const today = todayIsoDate();
  let org: string;
  let actorId: string;
  let other: string;

  function api(resources?: string[], organizationId = org) {
    return createApp({
      db, adminDb, resolveSession: async () => ({
        organizationId, actorId, actorRole: resources ? 'viewer' : 'owner', isOrgAdmin: !resources, canOverrideWarranty: false,
        permissions: resources && Object.fromEntries(resources.map(key => [key, ['view']])),
      }),
    });
  }

  function post(path: string, body: object) {
    return api().request('/api/recurring/' + path, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
  }

  async function schedule(name: string, days: number, extra = {}) {
    const response = await post('templates', {
      templateType: 'EP', name, nextRunDate: shift(days), processAsDraft: true, pattern: 'daily',
      payload: { amountMajor: '100.05' }, ...extra,
    });

    expect(response.status, await response.clone().text()).toBe(201);

    return (await response.json() as { template: { id: string } }).template.id;
  }

  beforeAll(async () => {
    const slug = 'due-' + crypto.randomUUID().slice(0, 12);

    org = (await bootstrapTenantOrg(adminDb, { name: 'Daily', slug })).org.id;
    other = (await bootstrapTenantOrg(adminDb, { name: 'Elsewhere', slug: slug + 'other' })).org.id;
    actorId = await ensureOrgOwnerUser(adminDb, org, slug + '@example.test');
    await schedule('Future', 1);
    await schedule('Overdue', -14);
    await schedule('First date only', -1, { remainingOccurrences: 1 });
    await schedule('Last date only', 0, { endDate: today });

    const paused = await schedule('Paused', -3);

    expect((await api().request('/api/recurring/templates/' + paused + '/status', {
      method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'paused' }),
    })).status).toBe(200);
  });

  it('labels a truncated queue, excludes paused and future dates and keeps both limits and today inclusive', async () => {
    const response = await api(['missed_recurrence']).request('/api/recurring/overview');
    const queue = await response.json() as { missedQueue: { scheduledDate: string; next: boolean }[] };

    expect(response.status).toBe(200);
    expect(queue).toMatchObject({
      missedCount: 14, moreDue: true, queueLimit: 12, templates: [], customers: [], businessUnits: [], bankAccounts: [], products: [],
    });
    expect(queue.missedQueue.filter(item => item.next).length).toBe(3);
    expect(queue.missedQueue.map(item => item.scheduledDate)).toEqual([
      ...Array.from({ length: 12 }, (_, index) => shift(index - 14)), shift(-1), today,
    ]);
    expect((await api([]).request('/api/recurring/overview')).status).toBe(403);
    expect((await api([]).request('/api/recurring/history')).status).toBe(403);
    expect((await api(['recurring_templates']).request('/api/recurring/history')).status).toBe(403);
    expect(await (await api(['recurring_templates']).request('/api/recurring/overview')).json())
      .toMatchObject({ missedCount: 0, moreDue: false, missedQueue: [], executions: [] });
    expect(await (await api(['missed_recurrence'], other).request('/api/recurring/overview')).json())
      .toMatchObject({ missedCount: 0, moreDue: false, missedQueue: [] });
  });

  it('shows one execution after concurrent retries and never confuses a draft with a posted entry', async () => {
    const id = await schedule('Monthly Plan', 0, { pattern: 'monthly' });
    const path = 'templates/' + id + '/execute';
    const result = await Promise.all([post(path, { scheduledDate: today }), post(path, { scheduledDate: today })]);

    expect(result.map(res => res.status)).toEqual([201, 201]);

    const response = await api(['missed_recurrence']).request('/api/recurring/history?q=Plan&status=draft_created');
    const data = await response.json() as { rows: { generatedVoucherNo: string }[] };

    expect(data).toMatchObject({ total: 1, rows: [{
      templateId: id, templateName: 'Monthly Plan', scheduledDate: today, templateType: 'EP', pattern: 'monthly',
      status: 'draft_created', executedAt: expect.any(String), id: expect.any(String), generatedVoucherNo: expect.any(String),
    }] });

    const voucher = encodeURIComponent(data.rows[0]?.generatedVoucherNo ?? '');

    expect(await (await api().request('/api/recurring/history?q=' + voucher)).json()).toMatchObject({ total: 1 });
    expect(await (await api().request('/api/recurring/history?q=' + today)).json()).toMatchObject({ total: 1 });
    expect(await (await api().request('/api/recurring/history?q=Plan&status=posted')).json()).toEqual({ total: 0, rows: [] });
    expect(await (await api(['missed_recurrence'], other).request('/api/recurring/history')).json()).toEqual({ total: 0, rows: [] });
  });

  it('reads beyond the old 50-row cap, treats wildcard characters literally and breaks ordering ties', async () => {
    const id = await schedule('Parking %_ Garage', 1);

    await withTenantTx(db, org, tx => tx.insert(recurringExecutions).values(Array.from({ length: 52 }, (_, index) => ({
      organizationId: org, templateId: id, scheduledDate: shift(-index), status: 'posted', errorMessage: 'internal context',
    }))));

    const path = '/api/recurring/history?status=posted&q=%25_&limit=50';
    const page = async (offset: number) => (await api().request(path + '&offset=' + offset)).json() as Promise<{ total: number; rows: { id: string }[] }>;
    const first = await page(0);
    const next = await page(50);

    expect(first.total).toBe(52);
    expect(next.rows.length).toBe(2);
    expect(first).toEqual(await page(0));
    expect(new Set([...first.rows, ...next.rows].map(r => r.id)).size).toBe(52);
    expect(JSON.stringify(first)).not.toContain('internal context');
    expect((await api().request('/api/recurring/history?status=all')).status).toBe(400);
    expect((await api().request('/api/recurring/history?limit=101')).status).toBe(400);
  });

  it('rejects out-of-order dates without changing the schedule or posting a draft', async () => {
    const id = await schedule('Chronological', -2, { remainingOccurrences: 3 });
    const path = 'templates/' + id + '/execute';

    for (const scheduledDate of [today, shift(-3), shift(1)]) {
      expect((await post(path, { scheduledDate })).status).toBe(409);
    }

    expect(await (await api().request('/api/recurring/history?q=Chronological')).json()).toEqual({ total: 0, rows: [] });
    expect(await (await post(path, { scheduledDate: shift(-2) })).json()).toMatchObject({
      replayed: false, execution: { scheduledDate: shift(-2), nextRunDate: shift(-1) },
    });
  });

  it('replays the final occurrence after completion even with concurrent requests', async () => {
    const id = await schedule('Terminal', -2, { remainingOccurrences: 1 });
    const path = 'templates/' + id + '/execute';
    const scheduledDate = shift(-2);
    const responses = await Promise.all([post(path, { scheduledDate }), post(path, { scheduledDate })]);

    expect(responses.map(r => r.status)).toEqual([201, 201]);

    const data = await Promise.all(responses.map(r => r.json() as Promise<{ replayed: boolean; execution: { id: string } }>));

    expect(data.map(r => r.replayed).sort()).toEqual([false, true]);
    expect(data[0]?.execution.id).toBe(data[1]?.execution.id);
    expect(await (await post(path, {})).json()).toMatchObject({ replayed: true, execution: { scheduledDate } });
    expect((await post(path, { scheduledDate: today })).status).toBe(409);
  });

  it('rejects future dates and never runs beyond today in a batch', async () => {
    const id = await schedule('Tomorrow', 1, { remainingOccurrences: 1 });
    const path = 'templates/' + id + '/execute';
    const request = await post(path, { scheduledDate: shift(1) });

    await schedule('Ahead', 2, { remainingOccurrences: 1 });
    await post('run-due', { asOfDate: shift(5) });
    expect.soft(request.status).toBe(409);
    expect(await (await api().request('/api/recurring/history?q=Ahead')).json()).toEqual({ total: 0, rows: [] });
    expect(await (await api().request('/api/recurring/history?q=Tomorrow')).json()).toEqual({ total: 0, rows: [] });
  });
});
