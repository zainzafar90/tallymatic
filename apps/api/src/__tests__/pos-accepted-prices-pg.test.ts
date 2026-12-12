import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb, inventoryCostLayers, journalEntries, products, salesInvoices, withTenantTx } from '@tezaccount/db';
import { createApp } from '../app.js';
import { loadApiConfig } from '../config/env.js';
import { todayIsoDate } from '../infra/tenant-context.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';

describe.skipIf(!process.env.RUN_PG_TESTS)('POS accepted prices', () => {
  it('rechecks the quote atomically on paid, credit and offline sales, then safely replays the confirmed payload', async () => {
    const config = loadApiConfig();
    const adminDb = createDb(config.databaseAdminUrl);
    const db = createDb(config.databaseUrl);
    const slug = `posq-${crypto.randomUUID().slice(0, 12)}`;
    const { org } = await bootstrapTenantOrg(adminDb, { name: 'POS quote', slug });
    const actorId = await ensureOrgOwnerUser(adminDb, org.id, `${slug}@example.test`);
    const app = createApp({
      db, adminDb, nodeEnv: 'test',
      resolveSession: async () => ({
        organizationId: org.id, actorId, actorRole: 'owner', canOverrideWarranty: true, isOrgAdmin: true,
      }),
    });
    const today = todayIsoDate();
    const request = (path: string, body: unknown, method = 'POST', headers?: Record<string, string>) =>
      app.request(`/api/${path}`, {
        method, headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID(), ...headers },
        body: JSON.stringify(body),
      });
    const unit = await request('masters/business-units', { code: 'GEN', name: 'General', colorHex: '#0F766E', isDefault: true });

    expect(unit.status).toBe(201);

    const product = await request('masters/products', { name: 'Cable', code: 'CABLE', salePriceMajor: '1200', purchaseCostMajor: '300' });
    expect(product.status, await product.clone().text()).toBe(201);
    const productId = ((await product.json()) as { product: { id: string } }).product.id;
    const stock = await request('inventory/adjustments', {
      productId, qty: 10, direction: 'in', unitCostMajor: '300', date: today,
    });

    expect(stock.status).toBe(201);
    await withTenantTx(db, org.id, tx => tx.update(products).set({ itemDiscountBps: 500 }).where(eq(products.id, productId)));

    const walkIn = await request('masters/customers', { businessName: 'Walk-in', defaultDiscountPct: 0 });
    const dealer = await request('masters/customers', { businessName: 'Member', defaultDiscountPct: 10 });
    const customerId = ((await dealer.json()) as { customer: { id: string } }).customer.id;
    const tier = await request('inventory/price-lists', {
      name: 'Dealer', customerIds: [customerId], items: [{ productId, customPriceMajor: '850', overrideDiscounts: false }],
    });
    const priceListId = ((await tier.json()) as { priceList: { id: string } }).priceList.id;
    const prices = async (who: string, option = '') =>
      (await app.request(`/api/pos/customer-prices/${who}?productIds=${productId}${option}`)).json();
    const sale = { customerId, saleDate: today, lines: [{ productId, qty: 1 }], paymentMode: 'cash' };
    const offline = { ...sale, clientOfflineId: 'queued-sale', capturedOffline: true };
    const quote = (unitPriceMinor: string, discountMinor: string, totalMinor: string) => ({
      priceListId, totalMinor, lines: [{ productId, unitPriceMinor, discountMinor, lineTotalMinor: totalMinor }],
    });
    const saved = quote('85000', '8500', '76500');
    const books = () => withTenantTx(db, org.id, async tx => ({
      sales: await tx.select({ id: salesInvoices.id }).from(salesInvoices),
      journals: await tx.select({ id: journalEntries.id }).from(journalEntries),
      layers: await tx.select({ qty: inventoryCostLayers.qtyRemainingBase }).from(inventoryCostLayers),
    }));

    expect(walkIn.status).toBe(201);
    expect(await prices('walk-in')).toMatchObject({
      priceListId: null, prices: { [productId]: { unitPriceMinor: '120000', defaultDiscountBps: 500 } },
    });
    expect(await prices(customerId)).toMatchObject({
      priceListId, prices: { [productId]: { unitPriceMinor: '85000', defaultDiscountBps: 1000 } },
    });
    expect(await prices(customerId, '&priceListId=none')).toMatchObject({
      priceListId: null, prices: { [productId]: { unitPriceMinor: '120000', defaultDiscountBps: 1000 } },
    });

    const live = await request('pos/checkout', { ...sale, clientOfflineId: 'live-sale', acceptedQuote: saved });

    expect(live.status, await live.clone().text()).toBe(201);
    expect(await live.json()).toMatchObject({ receipt: { totalMinor: '76500' } });

    const setRate = (rate: string) => request(`inventory/price-lists/${priceListId}/rates`, {
      items: [{ productId, customPriceMajor: rate, overrideDiscounts: true }],
    }, 'PUT');

    expect((await setRate('1150')).status).toBe(200);
    expect(await prices(customerId)).toMatchObject({
      priceListId, prices: { [productId]: { unitPriceMinor: '115000', defaultDiscountBps: 0 } },
    });

    const snapshot = await books();

    for (const input of [offline, { ...sale, clientOfflineId: 'online-sale' }, { ...sale, saleType: 'credit', clientOfflineId: 'credit-sale' }]) {
      const stale = await request('pos/checkout', { ...input, acceptedQuote: saved });

      expect(stale.status, await stale.clone().text()).toBe(412);
      expect(await stale.json()).toMatchObject({ code: 'POS_QUOTE_CHANGED' });
    }

    const badLine = quote('120000', '5000', '115000');
    const mismatched = await request('pos/checkout', { ...offline, acceptedQuote: badLine });
    const previous = await request('pos/checkout', sale, 'POST', { 'X-Pos-Expected-Total-Minor': '76500' });

    expect(mismatched.status).toBe(412);
    expect(previous.status).toBe(412);
    expect(await books()).toEqual(snapshot);

    const confirmed = { ...offline, acceptedQuote: quote('115000', '0', '115000') };
    const posted = await request('pos/checkout', confirmed);

    expect(posted.status, await posted.clone().text()).toBe(201);
    expect(await posted.json()).toMatchObject({ replayed: false, receipt: { totalMinor: '115000' } });
    expect((await setRate('1250')).status).toBe(200);

    const replayed = await request('pos/checkout', confirmed);

    expect(await replayed.json()).toMatchObject({ replayed: true, receipt: { totalMinor: '115000' } });
    expect((await request('pos/checkout', { ...offline, acceptedQuote: saved })).status).toBe(409);
    expect((await books()).sales).toHaveLength(2);

    const walkInQuote = { ...quote('120000', '6000', '114000'), priceListId: null };
    const retailSale = await request('pos/checkout', { ...sale, customerId: undefined, acceptedQuote: walkInQuote });

    expect(retailSale.status, await retailSale.clone().text()).toBe(201);
    expect(await retailSale.json()).toMatchObject({ receipt: { totalMinor: '114000' } });

    for (const [discountType, discountMinor, totalMinor] of [['pct', '6250', '118750'], ['amount', '500', '124500']] as const) {
      const discounted = await request('pos/checkout', {
        ...sale, discountType, discountValue: 5, acceptedQuote: quote('125000', discountMinor, totalMinor),
      });

      expect(discounted.status, await discounted.clone().text()).toBe(201);
      expect(await discounted.json()).toMatchObject({ receipt: { totalMinor } });
    }
  });
});
