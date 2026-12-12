import { describe, expect, it } from 'vitest';
import { createDb, outboundMessages, withTenantTx } from '@tezaccount/db';
import { createApp } from '../app.js';
import { loadApiConfig } from '../config/env.js';
import { db, shop } from './workflow-shop.fixture.js';

const path = 'platform/sms-log';

describe.skipIf(!process.env.RUN_PG_TESTS)('Stored SMS Log', () => {
  it('filters only this Organization’s SMS outcomes by status, literal recipient and Karachi creation day', async () => {
    const { orgId, request } = await shop();
    const other = await shop();
    const row = {
      organizationId: orgId, channel: 'sms', recipient: 'TEST%_01', subject: 'private',
      status: 'failed', body: 'secret', errorMessage: 'private', createdAt: new Date('2025-06-04T19:00:00Z'),
    };

    await withTenantTx(db, other.orgId, tx => tx.insert(outboundMessages).values({
      ...row, organizationId: other.orgId, status: 'foreign',
    }));
    await withTenantTx(db, orgId, tx => tx.insert(outboundMessages).values([
      row, { ...row, createdAt: new Date('2025-06-04T18:59:59.999Z') }, { ...row, createdAt: new Date('2025-06-05T19:00:00Z') },
      { ...row, channel: 'email', status: 'email_only' }, { ...row, channel: 'whatsapp' },
      { ...row, recipient: 'TESTxx01' }, { ...row, status: 'queued' },
      ...Array.from({ length: 35 }, (_, i) => ({ ...row, recipient: 'other' + i, status: 'sent' })),
    ]));

    const url = path + '?fromDate=2025-06-05&toDate=2025-06-05';
    const query = await request(url + '&status=failed&recipient=test%25_0');
    const result = await query.json();

    expect(query.status).toBe(200);
    expect(result).toMatchObject({
      total: 1, statuses: ['failed', 'queued', 'sent'],
      rows: [{ recipient: row.recipient, status: row.status, createdAt: row.createdAt.toISOString(), sentAt: null }],
    });
    expect(JSON.stringify(result)).not.toMatch(/secret|private|body|errorMessage|subject/);
    expect(await (await request(url + '&status=sent&limit=20&offset=34')).json()).toMatchObject({ total: 35, rows: [{ status: 'sent' }] });
    expect(await (await request(url)).json()).toMatchObject({ total: 38 });
    expect((await request(path + '?fromDate=2025-06-06&toDate=2025-06-05')).status).toBe(400);
    expect((await request(path + '?limit=999')).status).toBe(400);
  });

  it('requires platform access and the messaging view grant for restricted roles', async () => {
    const { orgId } = await shop();
    const adminDb = createDb(loadApiConfig().databaseAdminUrl);

    for (const actorRole of ['manager', 'clerk'] as const) {
      const permissions = { whatsapp_reminders: [] as string[] };
      const app = createApp({
        db, adminDb, nodeEnv: 'test',
        resolveSession: async () => ({
          organizationId: orgId, actorId: crypto.randomUUID(), actorRole, canOverrideWarranty: false, permissions,
        }),
      });

      expect((await app.request('/api/' + path)).status).toBe(403);
      permissions.whatsapp_reminders.push('view');
      expect((await app.request('/api/' + path)).status).toBe(actorRole === 'manager' ? 200 : 403);
    }
  });
});
