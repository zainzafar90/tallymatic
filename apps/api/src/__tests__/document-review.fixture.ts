import { createDb, users } from '@tezaccount/db';
import { expect } from 'vitest';
import { createApp } from '../app.js';
import { loadApiConfig } from '../config/env.js';
import { db, shop, today } from './workflow-shop.fixture.js';

export async function reviewShop() {
  const fixture = await shop();
  const adminDb = createDb(loadApiConfig().databaseAdminUrl);
  const [manager] = await adminDb.insert(users).values({ email: crypto.randomUUID() + '@example.test', name: 'Reviewer' }).returning();
  if (!manager) {
    throw new Error('Missing manager fixture');
  }

  const reviewer = (permissions?: Record<string, string[]>) => {
    const app = createApp({
      db, adminDb, nodeEnv: 'test',
      resolveSession: async () => ({
        organizationId: fixture.orgId, actorId: manager.id, actorRole: 'manager', isOrgAdmin: !permissions,
        permissions, canOverrideWarranty: false,
      }),
    });

    return (path: string, data?: object, key: string = crypto.randomUUID()) =>
      app.request('/api/' + path, {
        method: data ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
        body: data ? JSON.stringify(data) : undefined,
      });
  };
  const create = async (type: string) => {
    const purchase = type === 'PO';
    const path = purchase ? 'purchases/orders' : 'sales/pipeline';
    const lines = [1, 2].map(qty => ({ productId: fixture.line.productId, qty, unitCostMajor: '120.01' }));
    const input = purchase ? { supplierId: fixture.supplierId, orderDate: today, lines }
      : { customerId: fixture.customerId, docDate: today, docType: type, lines: [fixture.line, fixture.line] };
    const data = { ...input, requestApproval: true };
    const key = crypto.randomUUID();
    const res = await fixture.request(path, data, key);

    expect(res.status, await res.clone().text()).toBe(201);

    const result = await res.json() as Record<string, { id: string; status: string }>;
    const doc = result[purchase ? 'purchaseOrder' : 'document'];

    if (!doc) {
      throw new Error('Missing doc fixture');
    }

    expect(doc.status).toBe('pending_approval');
    expect(await (await fixture.request(path, data, key)).json()).toMatchObject({ replayed: true });

    return { id: doc.id, url: 'document-reviews/' + type + '/' + doc.id };
  };

  return { ...fixture, create, reviewer, review: reviewer() };
}
