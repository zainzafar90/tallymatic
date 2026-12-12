import { addDaysIso } from '@tezaccount/accounting-core';
import { reviewShop } from './document-review.fixture.js';
import { and, eq, sql } from 'drizzle-orm';
import { fulfillmentNotes, salesInvoiceLines, salesInvoices, stockLots, warehouses, withTenantTx } from '@tezaccount/db';
import { describe, expect, it } from 'vitest';
import { assertTenantInvariants } from './tenant-invariants.oracle.js';
import { db, shop, today } from './workflow-shop.fixture.js';

describe.skipIf(!process.env.RUN_PG_TESTS)('Sales source trace', () => {
  it('uses Customer terms on a Sales Order with no due date and preserves an explicit Invoice date', async () => {
    const { orgId, request, customerId, line } = await shop();

    for (const dueDate of [undefined, today]) {
      const created = await request('sales/orders', { customerId, docDate: today, lines: [line] });
      const { order } = await created.json() as { order: { id: string } };
      const posted = await request('sales/orders/' + order.id + '/invoice', { invoiceDate: today, dueDate });

      expect(posted.status).toBe(201);
      const [invoice] = await withTenantTx(db, orgId, tx => tx.select().from(salesInvoices).where(eq(salesInvoices.sourceOrderId, order.id)));

      expect(invoice?.dueDate).toBe(dueDate ?? addDaysIso(today, 30));
    }
  });

  it('uses the signed-in member price policy when a Quotation rate differs from today’s catalog', async () => {
    const { reviewer, customerId, line, request } = await reviewShop();
    const permissions = { sales_invoices: ['add'], sales_quotations: ['approve', 'add'], sales_orders: ['add'] };
    const restricted = reviewer(permissions);
    const privileged = reviewer({ ...permissions, price_override: ['approve'] });
    const terms = { customerId, docDate: today, lines: [{ ...line, unitPriceMajor: '825' }] };
    const data = { ...terms, docType: 'SQ' };
    const quote = await request('sales/pipeline', data);
    const { document } = await quote.json() as { document: { id: string } };
    const path = 'sales/quotes/' + document.id + '/approve';

    expect.soft((await restricted(path, { invoiceDate: today })).status).toBe(403);
    expect.soft((await restricted('sales/orders', terms)).status).toBe(403);
    expect.soft((await restricted('sales/pipeline', data)).status).toBe(403);
    expect((await privileged(path, { invoiceDate: today })).status).toBe(201);
  });

  it('refuses Invoice dates before a Quotation', async () => {
    const { request, customerId, line, past } = await shop();
    const quote = await request('sales/pipeline', { customerId, docDate: today, lines: [line], docType: 'SQ' });
    const { document } = await quote.json() as { document: { id: string } };

    expect((await request('sales/quotes/' + document.id + '/approve', { invoiceDate: past })).status).toBe(409);
  });

  for (const type of ['Quotation', 'Sales Order', 'Goods Dispatch Note']) {
    it('retains the ' + type + ' Branch and its stock from another counter', async () => {
      const { request, orgId, customerId, line } = await shop();
      const opened = await request('organization/branches', { code: 'NEW', name: 'New counter', isDefault: false });

      expect(opened.status, await opened.clone().text()).toBe(201);
      const { branch } = await opened.json() as { branch: { id: string } };
      const [local] = await withTenantTx(db, orgId, tx => tx.select().from(warehouses)
        .where(and(eq(warehouses.branchId, branch.id), eq(warehouses.warehouseType, 'standard'))));

      if (!local) {
        throw new Error('Missing warehouse');
      }

      const stock = await request('inventory/adjustments', {
        productId: line.productId, direction: 'in', qty: 4, unitCostMajor: '215', date: today, warehouseId: local.id,
      }, crypto.randomUUID(), 'POST', branch.id);

      expect(stock.status, await stock.clone().text()).toBe(201);
      const quote = type === 'Quotation';
      const response = await request('sales/pipeline', {
        customerId, docDate: today, lines: [line], docType: quote ? 'SQ' : 'SO',
      }, crypto.randomUUID(), 'POST', branch.id);

      expect(response.status, await response.clone().text()).toBe(201);
      const { document } = await response.json() as { document: { id: string } };
      const order = 'sales/orders/' + document.id;

      if (type === 'Goods Dispatch Note') {
        const sent = await request(order + '/dispatch', { docDate: today });

        expect(sent.status, await sent.clone().text()).toBe(201);
      }

      const result = await request(quote ? 'sales/quotes/' + document.id + '/approve' : order + '/invoice', { invoiceDate: today });

      expect(result.status, await result.clone().text()).toBe(201);
      const rows = await withTenantTx(db, orgId, tx => tx.select({
        branchId: salesInvoices.branchId, warehouseId: salesInvoiceLines.warehouseId,
      }).from(salesInvoices).innerJoin(salesInvoiceLines, eq(salesInvoiceLines.invoiceId, salesInvoices.id))
        .where(eq(salesInvoices.sourceOrderId, document.id)));

      expect(rows).toEqual([{ branchId: branch.id, warehouseId: local.id }]);
      const remaining = await withTenantTx(db, orgId, tx => tx.select({ qty: stockLots.qtyRemainingBase }).from(stockLots)
        .where(eq(stockLots.warehouseId, local.id)));

      expect(remaining.map(r => Number(r.qty))).toEqual([3]);
      await assertTenantInvariants(db, orgId, type);
    });
  }

  it('lists legacy Dispatch quantities when only one line matches the Product', async () => {
    const { orgId, customerId, line, request } = await shop();
    const created = await request('sales/orders', { customerId, docDate: today, lines: [line] });
    const { order } = await created.json() as { order: { id: string } };
    const dispatch = await request('sales/orders/' + order.id + '/dispatch', { docDate: today });

    expect(dispatch.status).toBe(201);
    await withTenantTx(db, orgId, tx => tx.update(fulfillmentNotes)
      .set({ linesJson: sql`${fulfillmentNotes.linesJson} #- '{0,orderLineId}'` }).where(eq(fulfillmentNotes.sourceOrderId, order.id)));
    expect(await (await request('sales/orders')).json()).toMatchObject({
      dispatches: [{ quantities: [{ name: 'Display', qty: '1' }] }],
    });
  });
});
