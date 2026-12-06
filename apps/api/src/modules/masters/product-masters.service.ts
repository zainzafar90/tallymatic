import { and, asc, eq } from 'drizzle-orm';
import {
  businessUnits,
  products,
  suppliers,
  uoms,
  withTenantTx,
  type TallymaticDb,
  type TallymaticTx,
} from '@tallymatic/db';
import {
  minorStringToBigInt,
  toMinor,
  type CreateProductInput,
  type UpdateProductInput,
} from '@tallymatic/shared';
import { DomainError, NotFoundError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { resolveTenantDefaultsTx } from '../../infra/tenant-context.js';
import { nextMasterCodeTx } from '../ledger/document-sequence.js';
import { serializeProduct } from './masters.query.js';

function resolveMinor(minorStr: string | undefined, major: string | number | undefined, fallback: bigint): bigint {
  if (minorStr !== undefined) {
    return minorStringToBigInt(minorStr);
  }

  if (major !== undefined) {
    return toMinor(major);
  }

  return fallback;
}

async function resolveDefaultUnitIdTx(tx: TallymaticTx, orgId: string, requested?: string): Promise<string | null> {
  if (requested) {
    const [unit] = await tx
      .select({ id: businessUnits.id })
      .from(businessUnits)
      .where(and(eq(businessUnits.id, requested), eq(businessUnits.organizationId, orgId)))
      .limit(1);

    if (!unit) {
      throw new DomainError('Business unit not found in this organization', 400, 'INVALID_BUSINESS_UNIT');
    }

    return unit.id;
  }

  const [fallback] = await tx
    .select({ id: businessUnits.id })
    .from(businessUnits)
    .where(eq(businessUnits.organizationId, orgId))
    .orderBy(asc(businessUnits.priorityRank))
    .limit(1);

  return fallback?.id ?? null;
}

async function resolveBaseUomIdTx(tx: TallymaticTx, orgId: string, requested?: string): Promise<string | null> {
  if (requested) {
    const [uom] = await tx
      .select({ id: uoms.id })
      .from(uoms)
      .where(and(eq(uoms.id, requested), eq(uoms.organizationId, orgId)))
      .limit(1);

    if (!uom) {
      throw new DomainError('Base UOM not found in this organization', 400, 'INVALID_UOM');
    }

    return uom.id;
  }

  const [fallback] = await tx
    .select({ id: uoms.id })
    .from(uoms)
    .where(eq(uoms.organizationId, orgId))
    .orderBy(asc(uoms.code))
    .limit(1);

  return fallback?.id ?? null;
}

async function assertSupplierTx(tx: TallymaticTx, orgId: string, supplierId?: string | null): Promise<void> {
  if (!supplierId) {
    return;
  }

  const [row] = await tx
    .select({ id: suppliers.id })
    .from(suppliers)
    .where(and(eq(suppliers.id, supplierId), eq(suppliers.organizationId, orgId)))
    .limit(1);

  if (!row) {
    throw new DomainError('Preferred supplier not found in this organization', 400, 'INVALID_SUPPLIER');
  }
}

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
            defaultBusinessUnitId: unitId,
            baseUomId: uomId,
            salePriceMinor: resolveMinor(payload.salePriceMinor, payload.salePriceMajor, 0n),
            purchaseCostMinor: resolveMinor(payload.purchaseCostMinor, payload.purchaseCostMajor, 0n),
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
    const [existing] = await tx
      .select()
      .from(products)
      .where(and(eq(products.id, input.productId), eq(products.organizationId, input.organizationId)))
      .limit(1);

    if (!existing) {
      throw new NotFoundError('Product not found');
    }

    const unitId =
      input.defaultBusinessUnitId !== undefined
        ? await resolveDefaultUnitIdTx(tx, input.organizationId, input.defaultBusinessUnitId)
        : existing.defaultBusinessUnitId;
    const uomId =
      input.baseUomId !== undefined
        ? await resolveBaseUomIdTx(tx, input.organizationId, input.baseUomId)
        : existing.baseUomId;

    await assertSupplierTx(tx, input.organizationId, input.preferredSupplierId);

    const [updated] = await tx
      .update(products)
      .set({
        code: input.code ?? existing.code,
        sku: input.sku ?? existing.sku,
        barcode: input.barcode ?? existing.barcode,
        hsCode: input.hsCode ?? existing.hsCode,
        name: input.name ?? existing.name,
        productType: input.productType ?? existing.productType,
        defaultBusinessUnitId: unitId,
        baseUomId: uomId,
        salePriceMinor: resolveMinor(input.salePriceMinor, input.salePriceMajor, existing.salePriceMinor),
        purchaseCostMinor: resolveMinor(input.purchaseCostMinor, input.purchaseCostMajor, existing.purchaseCostMinor),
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
