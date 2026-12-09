import { describe, expect, it } from 'vitest';
import { createDb } from '@tallymatic/db';
import { createApp } from '../app.js';
import { todayIsoDate } from '../infra/tenant-context.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tallymatic_admin@127.0.0.1:5435/tallymatic';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tallymatic_app:tallymatic_app_dev@127.0.0.1:5435/tallymatic';

describe.skipIf(!process.env.RUN_PG_TESTS)('Invoice explicit rate: preview and post agree', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('an explicit rate equal to the catalog price beats the price list in both preview and post', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const { org } = await bootstrapTenantOrg(adminDb, { name: `Rate Shop ${suffix}`, slug: `er-${suffix}` });
    const ownerId = await ensureOrgOwnerUser(adminDb, org.id, `er-${suffix}@tallymatic.pk`);
    const app = createApp({
      db: appDb,
      adminDb,
      resolveSession: async () => ({ organizationId: org.id, actorId: ownerId, actorRole: 'owner', canOverrideWarranty: true, isOrgAdmin: true }),
    });
    const send = async <T>(method: string, path: string, body: unknown, key?: string): Promise<T> => {
      const res = await app.request(path, {
        method,
        headers: { 'Content-Type': 'application/json', ...(key ? { 'Idempotency-Key': key } : {}) },
        body: JSON.stringify(body),
      });

      expect(res.status, await res.clone().text()).toBeLessThan(300);

      return (await res.json()) as T;
    };

    await send('POST', '/api/masters/business-units', { code: 'GEN', name: 'General', priorityRank: 1 });

    const sup = await send<{ supplier: { id: string } }>('POST', '/api/masters/suppliers', { businessName: 'Rate Supplier', termDays: 15 });
    const cust = await send<{ customer: { id: string } }>('POST', '/api/masters/customers', { businessName: 'Rate Customer', termDays: 10 });
    const prod = await send<{ product: { id: string } }>('POST', '/api/masters/products', { code: `RT-${suffix.slice(-4)}`, name: 'Rate Item', purchaseCostMajor: '50', salePriceMajor: '100' });
    const list = await send<{ priceList: { id: string } }>('POST', '/api/inventory/price-lists', { name: 'Eighty' });

    await send('PUT', `/api/inventory/price-lists/${list.priceList.id}/rates`, { items: [{ productId: prod.product.id, customPriceMajor: '80' }] });
    await send('PUT', `/api/inventory/price-lists/${list.priceList.id}/customers`, { customerIds: [cust.customer.id] });
    await send('POST', '/api/purchases/bills', {
      supplierId: sup.supplier.id, billDate: today, lines: [{ productId: prod.product.id, qty: 5, unitCostMajor: '50', taxRatePct: 0 }],
    }, `er-bill-${suffix}`);

    const line = { productId: prod.product.id, qty: 1, unitPriceMajor: '100', taxRatePct: 0 };
    const preview = await send<{ total: number }>('POST', '/api/sales/invoices/preview', { customerId: cust.customer.id, invoiceDate: today, lines: [line] });
    const inv = await send<{ invoiceId: string }>('POST', '/api/sales/invoices', {
      customerId: cust.customer.id, invoiceDate: today, lines: [line],
      inlineReceipt: { amountMajor: '100.00', paymentMode: 'cash', bankAccountCode: '230901' },
    }, `er-inv-${suffix}`);
    const detail = (await (await app.request(`/api/sales/invoices/${inv.invoiceId}/detail`)).json()) as { lines: Array<{ lineTotal: number }> };

    expect(preview.total).toBe(100);
    expect(detail.lines[0]?.lineTotal).toBe(preview.total);
  });
});
