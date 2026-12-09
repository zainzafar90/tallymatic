import { describe, expect, it } from 'vitest';
import { createDb } from '@tallymatic/db';
import { createApp } from '../app.js';
import { todayIsoDate } from '../infra/tenant-context.js';
import { createBusinessUnit } from '../modules/masters/business-unit-masters.service.js';
import { createProduct } from '../modules/masters/product-masters.service.js';
import { createSupplier } from '../modules/masters/supplier-masters.service.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tallymatic_admin@127.0.0.1:5435/tallymatic';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tallymatic_app:tallymatic_app_dev@127.0.0.1:5435/tallymatic';

function postJson(app: ReturnType<typeof createApp>, path: string, body: unknown) {
  return app.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Multi-Warehouse Transfers, Multi-UOM & Labels', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('transfers 1 BOX (12 PCS) between warehouses preserving exact Dual-Clock lot warranty and FIFO cost', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const tenant = await bootstrapTenantOrg(adminDb, { name: `WHCo ${suffix}`, slug: `wh-${suffix}` });
    const ownerId = await ensureOrgOwnerUser(adminDb, tenant.org.id, `wh-${suffix}@tallymatic.pk`);
    const app = createApp({
      db: appDb,
      adminDb,
      resolveSession: async () => ({
        organizationId: tenant.org.id,
        actorId: ownerId,
        actorRole: 'owner',
        canOverrideWarranty: true,
      }),
    });

    const [{ businessUnit }, { supplier }] = await Promise.all([
      createBusinessUnit(appDb, { organizationId: tenant.org.id, code: 'GEN', name: 'General', colorHex: '#0F766E', priorityRank: 1, isDefault: true }),
      createSupplier(appDb, { organizationId: tenant.org.id, businessName: 'Karachi Wholesale', termDays: 30, defaultSupplierWarrantyDays: 90, isTaxFiler: true }),
    ]);
    const { product } = await createProduct(appDb, {
      organizationId: tenant.org.id,
      name: 'Fast Charger 65W',
      productType: 'stock',
      defaultBusinessUnitId: businessUnit.id,
      salePriceMajor: 1500,
      purchaseCostMajor: 800,
      lowStockThreshold: 5,
      trackLots: true,
      trackSerials: false,
      trackShelfExpiry: false,
      warrantyCapPolicy: 'capped_by_supplier',
      supplierWarrantyBufferDays: 0,
    });

    const whRes = await postJson(app, '/api/inventory/warehouses', {
      code: 'POS-1',
      name: 'Hall Road Front Counter',
      warehouseType: 'pos_counter',
    });
    expect(whRes.status).toBe(201);
    const { warehouse: posWh } = (await whRes.json()) as { warehouse: { id: string } };

    const uomRes = await postJson(app, '/api/inventory/uoms', { code: 'BOX', name: 'Box of 12' });
    expect(uomRes.status).toBe(201);
    const { uom: boxUom } = (await uomRes.json()) as { uom: { id: string } };

    expect(
      (await postJson(app, `/api/inventory/products/${product.id}/uoms`, {
        uomId: boxUom.id,
        conversionFactor: 12,
        salePriceMajor: 17000,
      })).status
    ).toBe(201);

    expect(
      (await postJson(app, '/api/purchases/bills', {
        supplierId: supplier.id,
        billDate: today,
        lines: [
          {
            productId: product.id,
            qty: 24,
            unitCostMajor: 800,
            taxRatePct: 0,
            lotCode: 'CHG-LOT-24',
            supplierWarrantyUntil: '2027-06-30',
          },
        ],
      })).status
    ).toBe(201);

    const trfRes = await postJson(app, '/api/inventory/transfers', {
      transferDate: today,
      fromWarehouseId: tenant.mainWarehouse.id,
      toWarehouseId: posWh.id,
      productId: product.id,
      qty: 1,
      uomId: boxUom.id,
      notes: 'Restock POS counter with 1 box',
    });
    expect(trfRes.status).toBe(201);
    const { transfer } = (await trfRes.json()) as { transfer: { qtyBase: number; totalCostMinor: string } };
    expect(transfer.qtyBase).toBe(12);
    expect(transfer.totalCostMinor).toBe('960000');

    const overview = (await (await app.request('/api/inventory/warehouses-overview')).json()) as {
      warehouses: Array<{ id: string; totalUnitsOnHand: number }>;
    };
    const labelPage = (await (await app.request('/api/inventory/labels?limit=100')).json()) as {
      labels: Array<{ warehouseName: string; lotCode: string; supplierWarrantyUntil: string | null; qtyRemaining: number }>;
    };
    expect(overview.warehouses.find((w) => w.id === tenant.mainWarehouse.id)?.totalUnitsOnHand).toBe(12);
    expect(overview.warehouses.find((w) => w.id === posWh.id)?.totalUnitsOnHand).toBe(12);

    const destLabel = labelPage.labels.find((l) => l.warehouseName === 'Hall Road Front Counter');
    expect(destLabel?.lotCode).toBe('CHG-LOT-24');
    expect(destLabel?.supplierWarrantyUntil).toBe('2027-06-30');
    expect(destLabel?.qtyRemaining).toBe(12);
  });
});
