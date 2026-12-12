import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb, inventoryCostLayers, salesInvoices, withTenantTx } from '@tezaccount/db';
import { loadApiConfig } from '../config/env.js';
import { createApp } from '../app.js';
import { todayIsoDate } from '../infra/tenant-context.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';

describe.skipIf(!process.env.RUN_PG_TESTS)('Accepted Sales Invoice total', () => {
  const config = loadApiConfig();
  const adminDb = createDb(config.databaseAdminUrl);
  const db = createDb(config.databaseUrl);

  it('checks exact totals and protects replay for direct and batch submissions', async () => {
    const slug = 'preview-' + crypto.randomUUID().slice(0, 12);
    const { org } = await bootstrapTenantOrg(adminDb, { name: 'Price check', slug });
    const actorId = await ensureOrgOwnerUser(adminDb, org.id, slug + '@example.test');
    const app = createApp({
      adminDb, db,
      resolveSession: async () => ({ organizationId: org.id, actorId, actorRole: 'owner', isOrgAdmin: true, canOverrideWarranty: true }),
    });
    const today = todayIsoDate();
    const path = 'sales/invoices';
    const post = (route: string, body: unknown, key: string = crypto.randomUUID()) => app.request('/api/' + route, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
      body: JSON.stringify(body),
    });

    async function create<T>(url: string, body: unknown): Promise<T> {
      const res = await post(url, body);

      expect(res.status, await res.clone().text()).toBe(201);

      return await res.json() as T;
    }

    const { businessUnit } = await create<{ businessUnit: { id: string } }>('masters/business-units', {
      name: 'General', code: 'GEN', colorHex: '#0F766E', isDefault: true,
    });
    const { product } = await create<{ product: { id: string } }>('masters/products', {
      code: 'LCD', name: 'Display', salePriceMajor: '1200.05', purchaseCostMajor: '900', defaultBusinessUnitId: businessUnit.id,
    });
    const { customer } = await create<{ customer: { id: string } }>('masters/customers', { businessName: 'Buyer' });

    await create('inventory/adjustments', { direction: 'in', productId: product.id, qty: 24, unitCostMajor: '900', date: today });

    const invoice = {
      customerId: customer.id, invoiceDate: today, lines: [{ productId: product.id, qty: 2 }], expectedTotalMinor: '240010',
    };
    const preview = await post(path + '/preview', invoice);

    expect.soft(await preview.json()).toMatchObject({ total: 2400.1, totalMinor: '240010' });

    for (const batch of [false, true]) {
      const key = crypto.randomUUID();
      const submit = (expectedTotalMinor: string) => {
        const sale = { ...invoice, expectedTotalMinor };

        return batch ? post(path + '/batch', { invoices: [invoice, sale] }, key) : post(path, sale, key);
      };
      const mismatch = await submit('240011');

      expect.soft(mismatch.status).toBe(409);
      expect.soft(await mismatch.json()).toMatchObject({ code: 'INVOICE_TOTAL_CHANGED' });

      const accepted = await submit('240010');
      const replayed = await submit('240010');

      expect.soft(accepted.status).toBe(201);
      expect.soft(await replayed.json()).toMatchObject({ replayed: true });
      expect.soft((await submit('240011')).status).toBe(409);
    }

    await withTenantTx(db, org.id, async (tx) => {
      const rows = await tx.select().from(salesInvoices).where(eq(salesInvoices.organizationId, org.id));
      const [layer] = await tx.select().from(inventoryCostLayers).where(eq(inventoryCostLayers.productId, product.id));

      expect(rows).toHaveLength(3);
      expect(Number(layer?.qtyRemainingBase)).toBe(18);
    });
  });
});
