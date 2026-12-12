import { and, eq } from 'drizzle-orm';
import { approvalRequests, auditLogs, createDb, salesInvoices, salesOrders, users, withTenantTx } from '@tezaccount/db';
import { describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { loadApiConfig } from '../config/env.js';
import { db, shop, today } from './workflow-shop.fixture.js';

async function setup() {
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

const approve = { action: 'approve' };
const reject = { action: 'reject', reason: 'Unavailable this week' };
const accept = { action: 'accept', reason: 'Customer confirmed by phone' };

describe.skipIf(!process.env.RUN_PG_TESTS)('Optional document reviews', () => {
  it('keeps decisions independent, atomic, tenant-scoped and protected from the generic queue', async () => {
    const { create, request, review, reviewer, orgId } = await setup();
    const { id, url } = await create('SO');
    const other = await shop();

    expect((await other.request(url)).status).toBe(404);
    expect((await other.request(url, approve)).status).toBe(404);
    expect((await request(url, approve)).status).toBe(403);
    expect((await reviewer({ purchase_orders: ['view', 'approve'] })(url, approve)).status).toBe(403);
    expect((await reviewer({ sales_orders: ['view'] })(url, approve)).status).toBe(403);
    expect((await review(url, { action: 'reject', reason: '   ' })).status).toBe(400);
    expect((await review(url, accept)).status).toBe(409);
    expect((await request('sales/orders/' + id + '/dispatch', { docDate: today })).ok).toBe(false);
    expect((await request('sales/orders/' + id + '/invoice', { invoiceDate: today })).ok).toBe(false);

    const [approval] = await withTenantTx(db, orgId, tx => tx.select().from(approvalRequests).where(eq(approvalRequests.entityId, id)));

    if (!approval) {
      throw new Error('Missing approval fixture');
    }

    expect((await review('governance/approvals/' + approval.id + '/decide', { decision: 'approved' })).status).toBe(403);
    expect((await request('governance/approvals', { entityType: 'sales_order_review', entityId: crypto.randomUUID() })).status).toBe(403);
    await expect(withTenantTx(db, orgId, tx => tx.update(salesOrders).set({ status: 'approved' }).where(eq(salesOrders.id, id)))).rejects.toThrow();

    const key = crypto.randomUUID();
    const attempts = await Promise.all([review(url, approve, key), review(url, approve, key)]);

    expect(attempts.map(a => a.status)).toEqual([200, 200]);
    expect(await (await review(url, approve, key)).json()).toMatchObject({ status: 'approved', replayed: true });
    expect((await review(url, reject, key)).status).toBe(409);
    expect((await review(url, reject)).status).toBe(409);
    expect((await request('sales/orders/' + id + '/dispatch', { docDate: today })).status).toBe(201);

    const decisions = await withTenantTx(db, orgId, tx => tx.select().from(auditLogs)
      .where(and(eq(auditLogs.entityId, id), eq(auditLogs.eventType, 'approve'))));

    expect(decisions).toHaveLength(1);
  });

  it('serializes opposing Purchase Order reviews and protects purchasing amounts and stock', async () => {
    const { create, request, review, reviewer, supplierId, line } = await setup();
    const { id, url } = await create('PO');
    const hidden = reviewer({ purchase_orders: ['view', 'approve'] });
    const bill = () => request('purchases/bills', {
      supplierId, billDate: today, sourcePoId: id, lines: [{ productId: line.productId, qty: 1, unitCostMajor: '120.01' }],
    });

    expect((await hidden(url)).status).toBe(403);
    expect((await hidden(url, approve)).status).toBe(403);
    expect((await bill()).ok).toBe(false);
    expect(await (await review(url)).json()).toMatchObject({ canDecide: true, totalMinor: '36003' });

    const results = await Promise.all([review(url, approve), review(url, reject)]);

    expect(results.map(r => r.status).sort()).toEqual([200, 409]);
    expect((await bill()).ok).toBe(results[0].ok);
  });

  it('separates internal approval from recorded Customer acceptance and restores it on void', async () => {
    const { create, request, review } = await setup();
    const { id, url } = await create('SQ');
    const invoice = () => request('sales/quotes/' + id + '/approve', { invoiceDate: today });
    const convert = () => request('sales/quotes/' + id + '/convert', {});

    expect((await request('sales/quotes/' + id + '/reject', {})).ok).toBe(false);
    expect((await invoice()).ok).toBe(false);
    expect((await convert()).ok).toBe(false);
    expect(await (await review(url, approve)).json()).toMatchObject({ status: 'awaiting_acceptance' });
    expect((await invoice()).ok).toBe(false);
    expect((await convert()).ok).toBe(false);
    expect(await (await review(url, accept)).json()).toMatchObject({ status: 'accepted' });
    expect((await review(url, accept)).ok).toBe(false);

    const posted = await invoice();

    expect(posted.status, await posted.clone().text()).toBe(201);

    const { invoice: postedInvoice } = await posted.json() as { invoice: { id: string } };
    const voided = await request('sales/invoices/' + postedInvoice.id + '/void', { reason: 'Change to order', voidDate: today });

    expect(voided.ok, await voided.clone().text()).toBe(true);
    expect(await (await review(url)).json()).toMatchObject({ status: 'accepted' });
    expect((await convert()).status).toBe(201);
  });

  it('records a Customer refusal separately from prior internal approval', async () => {
    const { create, review, request } = await setup();
    const { url } = await create('SQ');
    const decline = { action: 'decline', reason: 'Customer declined the delivery date' };

    expect((await review(url, decline)).status).toBe(409);
    expect((await review(url, approve)).status).toBe(200);
    expect((await review(url, decline)).status).toBe(200);
    expect((await review(url, accept)).ok).toBe(false);
    expect(await (await review(url)).json()).toMatchObject({ status: 'customer_declined', reason: decline.reason });
    const report = await request('reports/run', { engineId: 'order_pipeline', presetName: 'sq_rejected' });

    expect(await report.json()).toMatchObject({ report: { rows: [{ status: 'customer_declined', reason: decline.reason }] } });
  });

  it('never inherits an expired Valid Until date as the Sales Invoice payment date', async () => {
    const { customerId, line, orgId, request, past } = await shop();
    const due = new Date(Date.parse(today) + 30 * 86400000).toISOString().slice(0, 10);

    for (const dueDate of [undefined, today]) {
      const result = await request('sales/pipeline', { customerId, docDate: past, dueDate: past, lines: [line], docType: 'SQ' });
      const { document } = await result.json() as { document: { id: string } };
      const invalid = await request('sales/quotes/' + document.id + '/approve', { invoiceDate: today, dueDate: past });

      expect(invalid.status).toBe(400);

      const posted = await request('sales/quotes/' + document.id + '/approve', { invoiceDate: today, dueDate });

      expect(posted.status).toBe(201);

      const [invoice] = await withTenantTx(db, orgId, tx => tx.select().from(salesInvoices)
        .where(eq(salesInvoices.sourceOrderId, document.id)));

      expect(invoice?.dueDate).toBe(dueDate ?? due);
    }
  });

  it('reports current rejected orders and their lines, preserving reasons and document totals', async () => {
    const { create, request, review } = await setup();

    for (const type of ['SO', 'PO', 'SQ']) {
      const { id, url } = await create(type);
      const status = type === 'SQ' ? 'review_rejected' : 'rejected';

      expect(await (await review(url, reject)).json()).toMatchObject({ status });
      expect((await review(url, approve)).status).toBe(409);

      if (type === 'SQ') {
        expect((await request('sales/quotes/' + id + '/reopen', {})).ok).toBe(false);
      }

      for (const detail of ['', '_detail']) {
        const input = { engineId: 'order_pipeline', presetName: type.toLowerCase() + '_rejected' + detail };
        const result = await request('reports/run', input);

        expect(result.ok, await result.clone().text()).toBe(true);

        const { report } = await result.json() as { report: { rows: object[] } };

        expect(report.rows).toHaveLength(detail ? 2 : 1);
        expect(report.rows[0]).toMatchObject({ type, status, reason: reject.reason });

        if (!detail) {
          expect(report.rows[0]).toMatchObject({ total: type === 'PO' ? 360.03 : 2000 });
        }

        expect(await (await request('reports/export', { ...input, format: 'csv' })).text()).toContain(reject.reason);
      }
    }
  });
});
