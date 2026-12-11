import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { createDb, salesInvoiceLines, salesInvoices } from '@tezaccount/db';
import { createApp } from '../app.js';
import { todayIsoDate } from '../infra/tenant-context.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tezaccount_admin@127.0.0.1:5435/tezaccount';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tezaccount_app:tezaccount_app_dev@127.0.0.1:5435/tezaccount';

describe.skipIf(!process.env.RUN_PG_TESTS)('Wave 4B: Dealer Price Tiers, Overrides, Audit & Admin (PG 17)', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('resolves explicit/customer/default tiers, audits price_source, and supports admin rename/default/archive/rate delete', async () => {
    const sfx = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const tenant = await bootstrapTenantOrg(adminDb, { name: `TierOrg ${sfx}`, slug: `tierorg-${sfx}` });
    const orgId = tenant.org.id;
    const ownerId = await ensureOrgOwnerUser(adminDb, orgId, `tier-${sfx}@tezaccount.pk`);
    const app = createApp({
      db: appDb, adminDb, nodeEnv: 'test',
      resolveSession: async () => ({
        organizationId: orgId, actorId: ownerId, actorRole: 'owner',
        canOverrideWarranty: true, isOrgAdmin: true,
      }),
    });
    const req = (method: string, path: string, body?: Record<string, unknown>) =>
      app.request(path, {
        method, headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });

    const unitRes = await req('POST', '/api/masters/business-units', {
      code: 'GEN', name: 'General', colorHex: '#0F766E', priorityRank: 1, isDefault: true,
    });
    const unitId = ((await unitRes.json()) as { businessUnit: { id: string } }).businessUnit.id;

    expect(unitRes.status).toBe(201);

    const prodRes = await req('POST', '/api/masters/products', {
      code: `PNL-${sfx}`, name: `OLED Panel ${sfx}`, productType: 'stock',
      defaultBusinessUnitId: unitId, salePriceMajor: '1500', purchaseCostMajor: '900',
    });
    const prodId = ((await prodRes.json()) as { product: { id: string } }).product.id;

    expect(prodRes.status).toBe(201);

    const adjRes = await req('POST', '/api/inventory/adjustments', {
      productId: prodId, direction: 'in', qty: 30, unitCostMajor: '900',
      date: today, reference: `INIT-${sfx}`,
    });

    expect(adjRes.status, await adjRes.text()).toBe(201);

    const dealerPlRes = await req('POST', '/api/inventory/price-lists', {
      name: `Dealer Tier ${sfx}`, description: 'Wholesale counter rates', isDefault: false,
      items: [{ productId: prodId, customPriceMajor: '1100', overrideDiscounts: true }],
    });
    const dealerPlId = ((await dealerPlRes.json()) as { priceList: { id: string } }).priceList.id;

    expect(dealerPlRes.status).toBe(201);

    const vipPlRes = await req('POST', '/api/inventory/price-lists', {
      name: `VIP Tier ${sfx}`, isDefault: false,
      items: [{ productId: prodId, customPriceMajor: '950', overrideDiscounts: true }],
    });
    const vipPlId = ((await vipPlRes.json()) as { priceList: { id: string } }).priceList.id;

    expect(vipPlRes.status).toBe(201);

    const renameRes = await req('PATCH', `/api/inventory/price-lists/${dealerPlId}`, {
      name: `Dealer ${sfx}`, description: 'Updated wholesale tier',
    });

    expect(renameRes.status, await renameRes.text()).toBe(200);

    const custRetailRes = await req('POST', '/api/masters/customers', { businessName: `Retail Buyer ${sfx}`, isTaxFiler: true });
    const retailCustId = ((await custRetailRes.json()) as { customer: { id: string; priceListId: string | null } }).customer.id;
    const custDealerRes = await req('POST', '/api/masters/customers', {
      businessName: `Dealer Buyer ${sfx}`, isTaxFiler: true, priceListId: dealerPlId,
    });
    const dealerCustBody = (await custDealerRes.json()) as { customer: { id: string; priceListId: string | null } };
    const dealerCustId = dealerCustBody.customer.id;

    expect(custRetailRes.status).toBe(201);
    expect(custDealerRes.status).toBe(201);
    expect(dealerCustBody.customer.priceListId).toBe(dealerPlId);

    const mastersBody = (await (await req('GET', '/api/masters?entity=customers')).json()) as {
      customers: Array<{ id: string; priceListId: string | null }>;
      priceLists: Array<{ id: string; name: string }>;
    };

    expect(mastersBody.priceLists.some((p) => p.id === dealerPlId && p.name === `Dealer ${sfx}`)).toBe(true);
    expect(mastersBody.customers.find((c) => c.id === dealerCustId)?.priceListId).toBe(dealerPlId);

    const prevOverride = (await (await req('POST', '/api/sales/invoices/preview', {
      customerId: retailCustId,
      priceListId: dealerPlId,
      lines: [{ productId: prodId, qty: 2 }],
    })).json()) as { priceListId: string | null; priceListName: string | null; total: number; lines: Array<{ unitPrice: number; priceSource: string }> };

    expect(prevOverride.priceListId).toBe(dealerPlId);
    expect(prevOverride.priceListName).toBe(`Dealer ${sfx}`);
    expect(prevOverride.total).toBe(2200);
    expect(prevOverride.lines[0]?.priceSource).toBe('price_list');

    const invDealerRes = await req('POST', '/api/sales/invoices', {
      customerId: retailCustId, priceListId: dealerPlId, invoiceDate: today,
      lines: [{ productId: prodId, qty: 1 }, { productId: prodId, qty: 1, unitPriceMajor: '1050' }],
    });
    const invDealerBody = (await invDealerRes.json()) as { invoiceId: string };
    const invDealerId = invDealerBody.invoiceId;

    expect(invDealerRes.status, JSON.stringify(invDealerBody)).toBe(201);

    const [siDealer] = await adminDb.select().from(salesInvoices).where(eq(salesInvoices.id, invDealerId));
    const silDealer = await adminDb.select().from(salesInvoiceLines).where(eq(salesInvoiceLines.invoiceId, invDealerId));

    expect(siDealer?.priceListId).toBe(dealerPlId);
    expect(silDealer.find((l) => l.lineNo === 1)?.priceSource).toBe('price_list');
    expect(silDealer.find((l) => l.lineNo === 1)?.listPriceMinor).toBe(110_000n);
    expect(silDealer.find((l) => l.lineNo === 2)?.priceSource).toBe('manual');
    expect(silDealer.find((l) => l.lineNo === 2)?.listPriceMinor).toBe(110_000n);
    expect(silDealer.find((l) => l.lineNo === 2)?.unitPriceMinor).toBe(105_000n);

    const invStdRes = await req('POST', '/api/sales/invoices', {
      customerId: dealerCustId, priceListId: null, invoiceDate: today,
      lines: [{ productId: prodId, qty: 1 }],
    });
    const invStdId = ((await invStdRes.json()) as { invoiceId: string }).invoiceId;

    expect(invStdRes.status).toBe(201);

    const [siStd] = await adminDb.select().from(salesInvoices).where(eq(salesInvoices.id, invStdId));
    const [silStd] = await adminDb.select().from(salesInvoiceLines).where(eq(salesInvoiceLines.invoiceId, invStdId));

    expect(siStd?.priceListId).toBeNull();
    expect(silStd?.priceSource).toBe('catalog');
    expect(silStd?.unitPriceMinor).toBe(150_000n);

    const posRateRes = await req('GET', `/api/pos/price-list-rates/${dealerPlId}?productIds=${prodId}`);
    const posRateBody = (await posRateRes.json()) as { priceListId: string; rates: Record<string, number> };

    expect(posRateRes.status).toBe(200);
    expect(posRateBody.rates[prodId]).toBe(1100);

    const posForcedStdRes = await req('GET', `/api/pos/customer-prices/${dealerCustId}?priceListId=none&productIds=${prodId}`);
    const posForcedStd = (await posForcedStdRes.json()) as { priceListId: string | null; rates: Record<string, number> };

    expect(posForcedStd.priceListId).toBeNull();
    expect(Object.keys(posForcedStd.rates)).toHaveLength(0);

    const posWalkInDealer = await req('POST', '/api/pos/checkout', {
      saleDate: today, priceListId: dealerPlId, paymentMode: 'cash', tenderedMajor: '1100',
      lines: [{ productId: prodId, qty: 1, taxRatePct: 0 }],
    });
    const posBody = (await posWalkInDealer.json()) as { receipt: { invoiceId: string; total: number } };

    expect(posWalkInDealer.status, JSON.stringify(posBody)).toBe(201);
    expect(posBody.receipt.total).toBe(1100);

    const [posSi] = await adminDb.select().from(salesInvoices).where(eq(salesInvoices.id, posBody.receipt.invoiceId));

    expect(posSi?.priceListId).toBe(dealerPlId);

    const setDefRes = await req('PATCH', `/api/inventory/price-lists/${vipPlId}`, { isDefault: true });

    expect(setDefRes.status).toBe(200);

    const defPrev = (await (await req('POST', '/api/sales/invoices/preview', {
      customerId: retailCustId,
      lines: [{ productId: prodId, qty: 1 }],
    })).json()) as { priceListId: string | null; total: number };

    expect(defPrev.priceListId).toBe(vipPlId);
    expect(defPrev.total).toBe(950);

    const delRateRes = await req('DELETE', `/api/inventory/price-lists/${vipPlId}/rates/${prodId}`);

    expect(delRateRes.status).toBe(200);
    expect((await req('DELETE', `/api/inventory/price-lists/${vipPlId}/rates/${prodId}`)).status).toBe(404);

    const archiveRes = await req('PATCH', `/api/inventory/price-lists/${dealerPlId}`, { status: 'inactive' });

    expect(archiveRes.status).toBe(200);

    const badDefaultRes = await req('PATCH', `/api/inventory/price-lists/${dealerPlId}`, { isDefault: true });

    expect(badDefaultRes.status).toBe(400);

    const archivedInvRes = await req('POST', '/api/sales/invoices', {
      customerId: retailCustId,
      priceListId: dealerPlId,
      invoiceDate: today,
      lines: [{ productId: prodId, qty: 1 }],
    });

    expect(archivedInvRes.status).toBe(400);
    expect(((await archivedInvRes.json()) as { code?: string }).code).toBe('ARCHIVED_PRICE_LIST');

    const clearCustRes = await req('PATCH', `/api/masters/customers/${dealerCustId}`, { priceListId: null });

    expect(clearCustRes.status).toBe(200);
    expect(((await clearCustRes.json()) as { customer: { priceListId: string | null } }).customer.priceListId).toBeNull();
  });
});
