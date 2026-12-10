import { describe, expect, it } from 'vitest';
import { createDb } from '@tezaccount/db';
import { createApp } from '../app.js';
import { todayIsoDate } from '../infra/tenant-context.js';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { createBusinessUnit } from '../modules/masters/business-unit-masters.service.js';
import { createCustomer } from '../modules/masters/customer-masters.service.js';
import { createProduct } from '../modules/masters/product-masters.service.js';
import { createSupplier } from '../modules/masters/supplier-masters.service.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tezaccount_admin@127.0.0.1:5435/tezaccount';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tezaccount_app:tezaccount_app_dev@127.0.0.1:5435/tezaccount';

function postJson(app: ReturnType<typeof createApp>, path: string, body: unknown) {
  return app.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe.skipIf(!process.env.RUN_PG_TESTS)('POS checkout idempotency', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('replays one sale for the same key and payload and rejects the same key with a different payload', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const tenant = await bootstrapTenantOrg(adminDb, { name: `PosIdem ${suffix}`, slug: `pi-${suffix}` });
    const ownerId = await ensureOrgOwnerUser(adminDb, tenant.org.id, `pi-${suffix}@tezaccount.pk`);
    const app = createApp({
      db: appDb,
      adminDb,
      resolveSession: async () => ({
        organizationId: tenant.org.id,
        actorId: ownerId,
        actorRole: 'owner',
        canOverrideWarranty: true,
        isOrgAdmin: true,
      }),
    });
    const [{ businessUnit }, { supplier }, { customer }] = await Promise.all([
      createBusinessUnit(appDb, { organizationId: tenant.org.id, code: 'POS', name: 'Counter', colorHex: '#0F766E', priorityRank: 1, isDefault: true }),
      createSupplier(appDb, { organizationId: tenant.org.id, businessName: 'Wholesale Hub', termDays: 30, defaultSupplierWarrantyDays: 90, isTaxFiler: true }),
      createCustomer(appDb, { organizationId: tenant.org.id, businessName: 'Walk-in Cash Counter', termDays: 0, defaultDiscountPct: 0, isTaxFiler: false }),
    ]);
    const { product } = await createProduct(appDb, {
      organizationId: tenant.org.id,
      name: 'USB-C Cable 2m',
      productType: 'stock',
      defaultBusinessUnitId: businessUnit.id,
      salePriceMajor: 750,
      purchaseCostMajor: 350,
      lowStockThreshold: 5,
      trackLots: true,
      trackSerials: false,
      trackShelfExpiry: false,
      warrantyCapPolicy: 'capped_by_supplier',
      supplierWarrantyBufferDays: 0,
    });

    expect(
      (await postJson(app, '/api/purchases/bills', {
        supplierId: supplier.id,
        billDate: today,
        lines: [{ productId: product.id, qty: 10, unitCostMajor: 350, taxRatePct: 0 }],
      })).status
    ).toBe(201);

    const key = `pos-retry-${suffix}`;
    const sale = (qty: number) => ({
      customerId: customer.id,
      saleDate: today,
      paymentMode: 'cash',
      bankAccountCode: NOMINAL_CODES.CASH_ON_HAND,
      clientOfflineId: key,
      lines: [{ productId: product.id, qty, unitPriceMajor: 750, taxRatePct: 0 }],
    });

    const first = await postJson(app, '/api/pos/checkout', sale(2));
    const retry = await postJson(app, '/api/pos/checkout', sale(2));
    const edited = await postJson(app, '/api/pos/checkout', sale(3));

    expect(first.status).toBe(201);
    expect(retry.status).toBe(201);
    expect(edited.status).toBe(409);

    const firstBody = (await first.json()) as { replayed: boolean; receipt: { invoiceId: string } };
    const retryBody = (await retry.json()) as { replayed: boolean; receipt: { invoiceId: string } };

    expect(firstBody.replayed).toBe(false);
    expect(retryBody.replayed).toBe(true);
    expect(retryBody.receipt.invoiceId).toBe(firstBody.receipt.invoiceId);
  });
});
