import { and, eq } from 'drizzle-orm';
import { products, withTenantTx, type TallymaticDb } from '@tallymatic/db';
import type { CreateProductInput, UpdateProductInput } from '@tallymatic/shared';
import { DomainError, NotFoundError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { resolveTenantDefaultsTx } from '../../infra/tenant-context.js';
import { nextMasterCodeTx } from '../ledger/document-sequence.js';
import { serializeProduct } from './masters.query.js';
import {
  assertCategoryTx,
  assertSupplierTx,
  resolveBaseUomIdTx,
  resolveDefaultUnitIdTx,
  resolveProductMinor,
} from './product-masters.helpers.js';

export async function createProduct(
  db: TallymaticDb,
  input: CreateProductInput & { organizationId: string; idempotencyKey?: string }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const { organizationId, idempotencyKey, ...payload } = input;
    const { result, replayed } = await runIdempotentTx(tx, {
      organizationId,
      idempotencyKey,
      scope: 'POST:/api/masters/products',
      requestPayload: payload,
      execute: async () => {
        const defaults = await resolveTenantDefaultsTx(tx, organizationId);
        const unitId = await resolveDefaultUnitIdTx(tx, organizationId, payload.defaultBusinessUnitId);
        const uomId = await resolveBaseUomIdTx(tx, organizationId, payload.baseUomId);

        await assertSupplierTx(tx, organizationId, payload.preferredSupplierId);
        await assertCategoryTx(tx, organizationId, payload.categoryId);

        const code = payload.code ?? (await nextMasterCodeTx(tx, organizationId, defaults.branchId, 'SKU'));
        const [created] = await tx
          .insert(products)
          .values({
            organizationId,
            code,
            sku: payload.sku ?? code,
            barcode: payload.barcode ?? null,
            hsCode: payload.hsCode ?? null,
            name: payload.name,
            productType: payload.productType,
            categoryId: payload.categoryId ?? null,
            defaultBusinessUnitId: unitId,
            baseUomId: uomId,
            salePriceMinor: resolveProductMinor(payload.salePriceMinor, payload.salePriceMajor, 0n),
            purchaseCostMinor: resolveProductMinor(payload.purchaseCostMinor, payload.purchaseCostMajor, 0n),
            lowStockThreshold: payload.lowStockThreshold,
            preferredSupplierId: payload.preferredSupplierId ?? null,
            trackLots: payload.trackLots,
            trackSerials: payload.trackSerials,
            trackShelfExpiry: payload.trackShelfExpiry,
            defaultShelfLifeDays: payload.defaultShelfLifeDays ?? null,
            defaultSupplierWarrantyDays: payload.defaultSupplierWarrantyDays ?? null,
            defaultCustomerWarrantyDays: payload.defaultCustomerWarrantyDays ?? null,
            warrantyCapPolicy: payload.warrantyCapPolicy,
            supplierWarrantyBufferDays: payload.supplierWarrantyBufferDays,
          })
          .returning();

        if (!created) {
          throw new DomainError('Failed to create product', 500, 'PRODUCT_CREATE_FAILED');
        }

        return serializeProduct(created);
      },
    });

    return { product: result, replayed };
  });
}

export async function updateProduct(
  db: TallymaticDb,
  input: UpdateProductInput & { organizationId: string; productId: string }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const [existing] = await tx.select().from(products)
      .where(and(eq(products.id, input.productId), eq(products.organizationId, input.organizationId))).limit(1);

    if (!existing) {
      throw new NotFoundError('Product not found');
    }

    const unitId = input.defaultBusinessUnitId !== undefined
      ? await resolveDefaultUnitIdTx(tx, input.organizationId, input.defaultBusinessUnitId)
      : existing.defaultBusinessUnitId;
    const uomId = input.baseUomId !== undefined
      ? await resolveBaseUomIdTx(tx, input.organizationId, input.baseUomId)
      : existing.baseUomId;

    await assertSupplierTx(tx, input.organizationId, input.preferredSupplierId);
    await assertCategoryTx(tx, input.organizationId, input.categoryId);

    const [updated] = await tx
      .update(products)
      .set({
        code: input.code ?? existing.code,
        sku: input.sku ?? existing.sku,
        barcode: input.barcode ?? existing.barcode,
        hsCode: input.hsCode ?? existing.hsCode,
        name: input.name ?? existing.name,
        productType: input.productType ?? existing.productType,
        categoryId: input.categoryId !== undefined ? input.categoryId : existing.categoryId,
        defaultBusinessUnitId: unitId,
        baseUomId: uomId,
        salePriceMinor: resolveProductMinor(input.salePriceMinor, input.salePriceMajor, existing.salePriceMinor),
        purchaseCostMinor: resolveProductMinor(input.purchaseCostMinor, input.purchaseCostMajor, existing.purchaseCostMinor),
        lowStockThreshold: input.lowStockThreshold ?? existing.lowStockThreshold,
        preferredSupplierId: input.preferredSupplierId !== undefined ? input.preferredSupplierId : existing.preferredSupplierId,
        trackLots: input.trackLots ?? existing.trackLots,
        trackSerials: input.trackSerials ?? existing.trackSerials,
        trackShelfExpiry: input.trackShelfExpiry ?? existing.trackShelfExpiry,
        defaultShelfLifeDays: input.defaultShelfLifeDays !== undefined ? input.defaultShelfLifeDays : existing.defaultShelfLifeDays,
        defaultSupplierWarrantyDays: input.defaultSupplierWarrantyDays !== undefined ? input.defaultSupplierWarrantyDays : existing.defaultSupplierWarrantyDays,
        defaultCustomerWarrantyDays: input.defaultCustomerWarrantyDays !== undefined ? input.defaultCustomerWarrantyDays : existing.defaultCustomerWarrantyDays,
        warrantyCapPolicy: input.warrantyCapPolicy ?? existing.warrantyCapPolicy,
        supplierWarrantyBufferDays: input.supplierWarrantyBufferDays ?? existing.supplierWarrantyBufferDays,
        status: input.status ?? existing.status,
      })
      .where(and(eq(products.id, existing.id), eq(products.organizationId, input.organizationId)))
      .returning();

    if (!updated) {
      throw new NotFoundError('Product not found');
    }

    return serializeProduct(updated);
  });
}
