import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb, orgMemberPolicies, salesInvoices, withTenantTx } from '@tezaccount/db';
import { loadApiConfig } from '../config/env.js';
import { createApp } from '../app.js';
import { todayIsoDate, type AuthenticatedContext } from '../infra/tenant-context.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';

describe.skipIf(!process.env.RUN_PG_TESTS)('Sales Invoice manual rates and purchase cost visibility', () => {
  const config = loadApiConfig();
  const adminDb = createDb(config.databaseAdminUrl);
  const db = createDb(config.databaseUrl);

  it('checks resolved rates atomically and shows discounted pre-tax warnings only with cost access', async () => {
    const slug = 'rates-' + crypto.randomUUID().slice(0, 12);
    const { org } = await bootstrapTenantOrg(adminDb, { name: 'Manual rates', slug });
    const actorId = await ensureOrgOwnerUser(adminDb, org.id, slug + '@example.test');
    const staffId = await ensureOrgOwnerUser(adminDb, org.id, 'staff-' + slug + '@example.test');
    const member = and(eq(orgMemberPolicies.organizationId, org.id), eq(orgMemberPolicies.userId, staffId));
    const today = todayIsoDate();
    const path = '/api/sales/invoices';
    let actor: AuthenticatedContext = {
      organizationId: org.id, actorId, actorRole: 'owner', isOrgAdmin: true, canOverrideWarranty: true,
    };

    await adminDb.update(orgMemberPolicies).set({
      isOrgAdmin: false, fixedSaleRate: false, hideCostAndMargin: false, showLastPurchasePrice: false,
    }).where(member);

    const app = createApp({ adminDb, db, resolveSession: async () => actor });
    const post = (url: string, body: unknown) => app.request(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify(body),
    });

    async function create<T>(url: string, body: unknown): Promise<T> {
      const res = await post('/api/' + url, body);

      expect(res.status, await res.clone().text()).toBe(201);

      return await res.json() as T;
    }

    const { businessUnit } = await create<{ businessUnit: { id: string } }>('masters/business-units', {
      name: 'General', code: 'GEN', colorHex: '#0F766E', isDefault: true,
    });
    const { product } = await create<{ product: { id: string } }>('masters/products', {
      code: 'KIT', name: 'Repair Kit', salePriceMajor: '1200', purchaseCostMajor: '900', defaultBusinessUnitId: businessUnit.id,
    });

    await create('inventory/adjustments', { direction: 'in', productId: product.id, qty: 24, unitCostMajor: '900', date: today });

    const { priceList } = await create<{ priceList: { id: string } }>('inventory/price-lists', {
      name: 'Dealer', items: [{ productId: product.id, customPriceMajor: '1000', overrideDiscounts: false }],
    });
    const { customer } = await create<{ customer: { id: string } }>('masters/customers', {
      businessName: 'Retailer', priceListId: priceList.id,
    });
    const invoice = (line = {}) => ({
      customerId: customer.id, invoiceDate: today, lines: [{ productId: product.id, qty: 1, ...line }],
    });
    const preview = async (line: Record<string, unknown>) => {
      const res = await post(path + '/preview', invoice(line));

      expect(res.status).toBe(200);

      return ((await res.json()) as { lines: Array<Record<string, unknown>> }).lines[0];
    };
    const cheaper = { unitPriceMajor: '899.99' };
    const discounted = { qty: 1.5, discountPct: 11, taxRatePct: 18 };

    expect.soft(await preview(discounted)).toMatchObject({ belowPurchaseCost: true, lineTotal: 1575.3 });
    expect.soft(await preview({ discountPct: 10 })).toMatchObject({ belowPurchaseCost: false });
    expect.soft((await post(path, invoice(cheaper))).status).toBe(201);

    actor = {
      organizationId: org.id, actorId: staffId, actorRole: 'clerk', isOrgAdmin: false, canOverrideWarranty: false,
      permissions: { sales_invoices: ['add', 'view'] },
    };

    const denied = await preview(cheaper);

    expect.soft(denied).not.toHaveProperty('belowPurchaseCost');
    expect.soft(denied).toHaveProperty('requiredUnitPriceMinor', '100000');
    expect.soft((await post(path, { ...invoice(cheaper), isOrgAdmin: true, permissions: { price_override: ['approve'] } })).status).toBe(403);
    expect.soft((await post(path + '/batch', { invoices: [invoice(), invoice({ unitPriceMinor: '100001' })] })).status).toBe(403);

    const posted = await withTenantTx(db, org.id, (tx) => tx.select({ id: salesInvoices.id })
      .from(salesInvoices).where(eq(salesInvoices.organizationId, org.id)));

    expect.soft(posted).toHaveLength(1);
    expect((await post(path, invoice({ unitPriceMajor: '1000' }))).status).toBe(201);
    expect((await post(path, { ...invoice({ unitPriceMajor: '1200' }), priceListId: null })).status).toBe(201);

    actor.permissions = { ...actor.permissions, price_override: ['approve'], cost_visibility: ['view'] };

    const approved = await preview(cheaper);

    expect.soft(approved).toMatchObject({ belowPurchaseCost: true });
    expect.soft(approved).not.toHaveProperty('requiredUnitPriceMinor');
    expect((await post(path, invoice(cheaper))).status).toBe(201);

    await adminDb.update(orgMemberPolicies).set({ fixedSaleRate: true, hideCostAndMargin: true }).where(member);

    const fixed = await preview(cheaper);

    expect.soft(fixed).not.toHaveProperty('belowPurchaseCost');
    expect.soft(fixed).toHaveProperty('requiredUnitPriceMinor', '100000');
    expect((await post(path, invoice(cheaper))).status).toBe(403);
  });
});
