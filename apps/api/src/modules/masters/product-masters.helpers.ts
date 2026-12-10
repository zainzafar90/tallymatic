import { and, asc, eq } from 'drizzle-orm';
import { businessUnits, categories, suppliers, uoms, type TezAccountTx } from '@tezaccount/db';
import { minorStringToBigInt, toMinor } from '@tezaccount/shared';
import { DomainError } from '../../infra/errors.js';

export function resolveProductMinor(
  minorStr: string | undefined,
  major: string | number | undefined,
  fallback: bigint
): bigint {
  if (minorStr !== undefined) {
    return minorStringToBigInt(minorStr);
  }

  if (major !== undefined) {
    return toMinor(major);
  }

  return fallback;
}

export async function resolveDefaultUnitIdTx(tx: TezAccountTx, orgId: string, requested?: string): Promise<string | null> {
  if (requested) {
    const [unit] = await tx.select({ id: businessUnits.id }).from(businessUnits)
      .where(and(eq(businessUnits.id, requested), eq(businessUnits.organizationId, orgId))).limit(1);

    if (!unit) {
      throw new DomainError('Business unit not found in this organization', 400, 'INVALID_BUSINESS_UNIT');
    }

    return unit.id;
  }

  const [fallback] = await tx.select({ id: businessUnits.id }).from(businessUnits)
    .where(eq(businessUnits.organizationId, orgId)).orderBy(asc(businessUnits.priorityRank)).limit(1);

  return fallback?.id ?? null;
}

export async function resolveBaseUomIdTx(tx: TezAccountTx, orgId: string, requested?: string): Promise<string | null> {
  if (requested) {
    const [uom] = await tx.select({ id: uoms.id }).from(uoms)
      .where(and(eq(uoms.id, requested), eq(uoms.organizationId, orgId))).limit(1);

    if (!uom) {
      throw new DomainError('Base UOM not found in this organization', 400, 'INVALID_UOM');
    }

    return uom.id;
  }

  const [fallback] = await tx.select({ id: uoms.id }).from(uoms)
    .where(eq(uoms.organizationId, orgId)).orderBy(asc(uoms.code)).limit(1);

  return fallback?.id ?? null;
}

export async function assertCategoryTx(tx: TezAccountTx, orgId: string, categoryId?: string | null): Promise<void> {
  if (!categoryId) {
    return;
  }

  const [cat] = await tx.select({ id: categories.id }).from(categories)
    .where(and(eq(categories.id, categoryId), eq(categories.organizationId, orgId))).limit(1);

  if (!cat) {
    throw new DomainError('Category not found in this organization', 400, 'INVALID_CATEGORY');
  }
}

export async function assertSupplierTx(tx: TezAccountTx, orgId: string, supplierId?: string | null): Promise<void> {
  if (!supplierId) {
    return;
  }

  const [row] = await tx.select({ id: suppliers.id }).from(suppliers)
    .where(and(eq(suppliers.id, supplierId), eq(suppliers.organizationId, orgId))).limit(1);

  if (!row) {
    throw new DomainError('Preferred supplier not found in this organization', 400, 'INVALID_SUPPLIER');
  }
}
