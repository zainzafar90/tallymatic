import { expect } from 'vitest';
import { createDb } from '@tezaccount/db';
import { createApp } from '../app.js';
import { loadApiConfig } from '../config/env.js';
import { todayIsoDate } from '../infra/tenant-context.js';
import { createBusinessUnit } from '../modules/masters/business-unit-masters.service.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';

const config = loadApiConfig();
export const db = createDb(config.databaseUrl);
const adminDb = createDb(config.databaseAdminUrl);
export const today = todayIsoDate();

export async function shop() {
  const slug = 'flow-' + crypto.randomUUID().slice(0, 12);
  const { org } = await bootstrapTenantOrg(adminDb, { name: slug, slug });
  const actorId = await ensureOrgOwnerUser(adminDb, org.id, slug + '@example.test');
  const { businessUnit } = await createBusinessUnit(db, {
    organizationId: org.id, code: 'GEN', name: 'General', colorHex: '#0F766E', priorityRank: 1, isDefault: true,
  });
  const app = createApp({
    db, adminDb,
    resolveSession: async () => ({ organizationId: org.id, actorId, actorRole: 'owner', isOrgAdmin: true, canOverrideWarranty: true }),
  });
  const request = (path: string, payload?: object, key: string = crypto.randomUUID(), method = payload ? 'POST' : 'GET', branchId?: string) =>
    app.request('/api/' + path, {
      method, headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key, ...branchId ? { 'x-branch-id': branchId } : {} }, body: JSON.stringify(payload),
    });
  const customer = await request('masters/customers', { accountNumber: 'CUS1', businessName: 'Customer One', termDays: 30 });
  const supplier = await request('masters/suppliers', { accountNumber: 'SUP1', businessName: 'Supplier One', termDays: 30 });
  const product = await request('masters/products', {
    code: 'SKU1', name: 'Display', defaultBusinessUnitId: businessUnit.id, productType: 'stock',
    purchaseCostMajor: '200', salePriceMajor: '1000', warrantyCapPolicy: 'sale_relative', defaultCustomerWarrantyDays: 30,
  });
  const customerId = ((await customer.json()) as { customer: { id: string } }).customer.id;
  const supplierId = ((await supplier.json()) as { supplier: { id: string } }).supplier.id;
  const productId = ((await product.json()) as { product: { id: string } }).product.id;
  const past = new Date(Date.parse(today) - 4 * 86400000).toISOString().slice(0, 10);
  const bill = await request('purchases/bills', {
    supplierId, billDate: past, lines: [{ productId, qty: 12, unitCostMajor: '200', taxRatePct: 0, supplierWarrantyDays: 90 }],
  });

  expect(bill.status).toBe(201);

  return { orgId: org.id, request, customerId, supplierId, past, line: { productId, qty: 1, unitPriceMajor: '1000' } };
}
