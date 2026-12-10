import { describe, expect, it } from 'vitest';
import { createDb } from '@tezaccount/db';
import { createApp } from '../app.js';
import { todayIsoDate } from '../infra/tenant-context.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';
import { ensureDemoShopSeeded } from '../modules/tenant/seed-demo-shop.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tezaccount_admin@127.0.0.1:5435/tezaccount';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tezaccount_app:tezaccount_app_dev@127.0.0.1:5435/tezaccount';

function req(
  app: ReturnType<typeof createApp>,
  method: 'GET' | 'POST',
  path: string,
  body?: unknown,
  idemKey?: string
) {
  const headers: Record<string, string> = {};

  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  if (idemKey) {
    headers['Idempotency-Key'] = idemKey;
  }

  return app.request(path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Quick Return & Claim Returnable Lines', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('finds exact invoice lines by customer/docNo, cuts return directly off target invoice without touching older bills, and tracks claims', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const { orgId } = await ensureDemoShopSeeded(adminDb, appDb, `qr-${suffix}`);
    const ownerId = await ensureOrgOwnerUser(adminDb, orgId, `qr-${suffix}@tezaccount.pk`);
    const app = createApp({
      db: appDb,
      adminDb,
      resolveSession: async () => ({
        organizationId: orgId,
        actorId: ownerId,
        actorRole: 'owner',
        canOverrideWarranty: true,
        isOrgAdmin: true,
        hideCostAndMargin: false,
      }),
    });

    const supId = ((await (await req(app, 'POST', '/api/masters/suppliers', { businessName: `PowerCell ${suffix}`, termDays: 0 })).json()) as { supplier: { id: string } }).supplier.id;
    const custId = ((await (await req(app, 'POST', '/api/masters/customers', { businessName: 'Arsal Mobiles (Mughal Bhai)', termDays: 0 })).json()) as { customer: { id: string } }).customer.id;
    const batId = ((await (await req(app, 'POST', '/api/masters/products', {
      code: `BAT-${suffix.slice(-4)}`,
      name: 'iPhone 13 Zero-Cycle Battery',
      purchaseCostMajor: '1300',
      salePriceMajor: '1900',
      defaultCustomerWarrantyDays: 90,
      defaultSupplierWarrantyDays: 90,
    })).json()) as { product: { id: string } }).product.id;
    const cabId = ((await (await req(app, 'POST', '/api/masters/products', {
      code: `CAB-${suffix.slice(-4)}`,
      name: 'Braided C-to-L Cable',
      purchaseCostMajor: '2500',
      salePriceMajor: '4000',
    })).json()) as { product: { id: string } }).product.id;

    expect((await req(app, 'POST', '/api/purchases/bills', {
      supplierId: supId,
      billDate: today,
      lines: [
        { productId: batId, qty: 10, unitCostMajor: '1300', taxRatePct: 0, supplierWarrantyDays: 90 },
        { productId: cabId, qty: 5, unitCostMajor: '2500', taxRatePct: 0 },
      ],
    }, `qr-vi-${suffix}`)).status).toBe(201);

    /* 1. Older invoice SI #1 (PKR 4,000) and target invoice SI #2 with Doc No. Tauheed (PKR 1,900 battery) */
    const siOld = ((await (await req(app, 'POST', '/api/sales/invoices', {
      customerId: custId,
      invoiceDate: today,
      lines: [{ productId: cabId, qty: 1, unitPriceMajor: '4000', taxRatePct: 0 }],
    }, `qr-si1-${suffix}`)).json()) as { invoiceId: string; invoiceNumber: string });

    const siBat = ((await (await req(app, 'POST', '/api/sales/invoices', {
      customerId: custId,
      invoiceDate: today,
      reference: 'Tauheed',
      lines: [{ productId: batId, qty: 1, unitPriceMajor: '1900', taxRatePct: 0 }],
    }, `qr-si2-${suffix}`)).json()) as { invoiceId: string; invoiceNumber: string });

    const lookupRes = await req(app, 'GET', `/api/sales/returnable-lines?customerId=${custId}&q=Tauheed`);

    expect(lookupRes.status).toBe(200);
    const lookupJson = (await lookupRes.json()) as {
      lines: Array<{
        lineId: string;
        invoiceId: string;
        invoiceNumber: string;
        reference: string;
        returnableQty: number;
        invoiceBalanceDue: number;
        unitNetRate: number;
        warrantyStatus: string;
      }>;
    };

    expect(lookupJson.lines).toHaveLength(1);
    const targetLine = lookupJson.lines[0];

    expect(targetLine?.invoiceId).toBe(siBat.invoiceId);
    expect(targetLine?.reference).toBe('Tauheed');
    expect(targetLine?.returnableQty).toBe(1);
    expect(targetLine?.invoiceBalanceDue).toBe(1900);
    expect(targetLine?.unitNetRate).toBe(1900);
    expect(targetLine?.warrantyStatus).toBe('in_warranty');

    /* 2. Return battery directly against SI #2 -> cuts #2 to 0 Paid while older SI #1 remains 4,000 untouched */
    const creditRes = await req(app, 'POST', '/api/sales/credits', {
      invoiceId: siBat.invoiceId,
      creditDate: today,
      restockType: 'good_stock',
      lines: [{ invoiceLineId: targetLine?.lineId, productId: batId, qty: 1 }],
    }, `qr-sc-${suffix}`);

    expect(creditRes.status, await creditRes.clone().text()).toBe(201);

    const regAfter = (await (await req(app, 'GET', `/api/sales/invoices?customerId=${custId}&limit=10`)).json()) as {
      invoices: Array<{ id: string; balanceDue: number; status: string }>;
    };

    expect(regAfter.invoices.find((i) => i.id === siBat.invoiceId)?.balanceDue).toBe(0);
    expect(regAfter.invoices.find((i) => i.id === siBat.invoiceId)?.status).toBe('paid');
    expect(regAfter.invoices.find((i) => i.id === siOld.invoiceId)?.balanceDue).toBe(4000);

    const afterRet = (await (await req(app, 'GET', `/api/sales/returnable-lines?customerId=${custId}&q=Tauheed`)).json()) as {
      lines: unknown[];
    };

    expect(afterRet.lines).toHaveLength(0);

    /* 3. Two-qty invoice SI #3 -> invoice_credit (qty 1) + direct_swap (qty 1) exhausts returnableQty to 0 */
    const siTwo = ((await (await req(app, 'POST', '/api/sales/invoices', {
      customerId: custId,
      invoiceDate: today,
      reference: 'Claim-2pk',
      lines: [{ productId: batId, qty: 2, unitPriceMajor: '1900', taxRatePct: 0 }],
    }, `qr-si3-${suffix}`)).json()) as { invoiceId: string });
    const twoLookup = (await (await req(app, 'GET', `/api/sales/returnable-lines?invoiceId=${siTwo.invoiceId}`)).json()) as {
      lines: Array<{ lineId: string; returnableQty: number }>;
    };
    const twoLineId = twoLookup.lines[0]?.lineId ?? '';

    expect(twoLookup.lines[0]?.returnableQty).toBe(2);

    const claimCreditRes = await req(app, 'POST', '/api/claims', {
      customerId: custId,
      invoiceId: siTwo.invoiceId,
      invoiceLineId: twoLineId,
      claimDate: today,
      qty: 1,
      resolution: 'invoice_credit',
      surplusMode: 'unit_customer_credit',
      managerOverrideExpired: false,
      reason: 'Swollen cell',
    }, `qr-clm1-${suffix}`);

    expect(claimCreditRes.status, await claimCreditRes.clone().text()).toBe(201);

    const swapRes = await req(app, 'POST', '/api/claims', {
      customerId: custId,
      invoiceId: siTwo.invoiceId,
      invoiceLineId: twoLineId,
      claimDate: today,
      qty: 1,
      resolution: 'direct_swap',
      surplusMode: 'unit_customer_credit',
      managerOverrideExpired: false,
      reason: 'Dead terminal swap',
    }, `qr-clm2-${suffix}`);

    expect(swapRes.status, await swapRes.clone().text()).toBe(201);

    const exhausted = (await (await req(app, 'GET', `/api/sales/returnable-lines?invoiceId=${siTwo.invoiceId}`)).json()) as {
      lines: unknown[];
    };

    expect(exhausted.lines).toHaveLength(0);

    /* 4. Cross-tenant RLS isolation */
    const { org: otherOrg } = await bootstrapTenantOrg(adminDb, { name: `Other ${suffix}`, slug: `qro-${suffix}` });
    const otherOwnerId = await ensureOrgOwnerUser(adminDb, otherOrg.id, `qro-${suffix}@tezaccount.pk`);
    const otherApp = createApp({
      db: appDb,
      adminDb,
      resolveSession: async () => ({
        organizationId: otherOrg.id,
        actorId: otherOwnerId,
        actorRole: 'owner',
        canOverrideWarranty: true,
        isOrgAdmin: true,
      }),
    });
    const otherRes = (await (await req(otherApp, 'GET', `/api/sales/returnable-lines?customerId=${custId}`)).json()) as {
      lines: unknown[];
    };

    expect(otherRes.lines).toHaveLength(0);
  });
});
