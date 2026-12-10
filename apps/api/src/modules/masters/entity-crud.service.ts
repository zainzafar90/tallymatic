import { and, asc, eq, ne, sql } from 'drizzle-orm';
import {
  branches,
  categories,
  withTenantTx,
  type TallymaticDb,
} from '@tallymatic/db';
import type {
  CreateBranchInput,
  CreateCategoryInput,
  UpdateBranchInput,
  UpdateCategoryInput,
} from '@tallymatic/shared';
import { DomainError, NotFoundError } from '../../infra/errors.js';
import { createBranchWarehousesTx } from './branch-warehouses.helper.js';

export {
  createChequeBook,
  listChequeBooks,
  updateEmployee,
  updateTaxRate,
  updateWarehouse,
} from './entity-crud-ops.service.js';

export async function createCategory(db: TallymaticDb, orgId: string, input: CreateCategoryInput) {
  return withTenantTx(db, orgId, async (tx) => {
    const [existing] = await tx.select({ id: categories.id }).from(categories)
      .where(and(eq(categories.organizationId, orgId), sql`LOWER(${categories.name}) = LOWER(${input.name})`)).limit(1);

    if (existing) {
      throw new DomainError(`Category "${input.name}" already exists`, 409, 'DUPLICATE_CATEGORY');
    }

    const [created] = await tx.insert(categories).values({ organizationId: orgId, name: input.name }).returning();

    return { category: created };
  });
}

export async function updateCategory(db: TallymaticDb, orgId: string, id: string, input: UpdateCategoryInput) {
  return withTenantTx(db, orgId, async (tx) => {
    const [existing] = await tx.select().from(categories)
      .where(and(eq(categories.id, id), eq(categories.organizationId, orgId)))
      .for('update');

    if (!existing) {
      throw new NotFoundError('Category not found');
    }

    if (input.name && input.name.toLowerCase() !== existing.name.toLowerCase()) {
      const [dup] = await tx.select({ id: categories.id }).from(categories)
        .where(and(eq(categories.organizationId, orgId), sql`LOWER(${categories.name}) = LOWER(${input.name})`, ne(categories.id, id))).limit(1);

      if (dup) {
        throw new DomainError(`Category "${input.name}" already exists`, 409, 'DUPLICATE_CATEGORY');
      }
    }

    const patch: Partial<typeof categories.$inferInsert> = {};

    if (input.name !== undefined) {
      patch.name = input.name;
    }

    if (input.status !== undefined) {
      patch.status = input.status;
    }

    if (Object.keys(patch).length === 0) {
      return { category: existing };
    }

    const [updated] = await tx.update(categories)
      .set(patch)
      .where(and(eq(categories.id, id), eq(categories.organizationId, orgId))).returning();

    return { category: updated };
  });
}

export async function listBranches(db: TallymaticDb, orgId: string) {
  return withTenantTx(db, orgId, async (tx) => {
    const rows = await tx.select().from(branches)
      .where(eq(branches.organizationId, orgId))
      .orderBy(asc(branches.code));

    return { branches: rows };
  });
}

export async function createBranch(db: TallymaticDb, orgId: string, input: CreateBranchInput) {
  return withTenantTx(db, orgId, async (tx) => {
    const [dup] = await tx.select({ id: branches.id }).from(branches)
      .where(and(eq(branches.organizationId, orgId), eq(branches.code, input.code))).limit(1);

    if (dup) {
      throw new DomainError(`Branch code "${input.code}" already exists`, 409, 'DUPLICATE_BRANCH');
    }

    if (input.isDefault) {
      await tx.update(branches).set({ isDefault: false }).where(eq(branches.organizationId, orgId));
    }

    const [created] = await tx.insert(branches)
      .values({
        organizationId: orgId, code: input.code, name: input.name, isDefault: input.isDefault,
        phone: input.phone || null, address: input.address || null,
      }).returning();

    if (!created) {
      throw new DomainError('Branch insert returned no rows', 500, 'BRANCH_CREATE_FAILED');
    }

    const defaultWarehouseId = await createBranchWarehousesTx(tx, orgId, created);

    return { branch: { ...created, posDefaultsJson: { defaultWarehouseId } } };
  });
}

export async function updateBranch(db: TallymaticDb, orgId: string, id: string, input: UpdateBranchInput) {
  return withTenantTx(db, orgId, async (tx) => {
    const [existing] = await tx.select().from(branches)
      .where(and(eq(branches.id, id), eq(branches.organizationId, orgId))).limit(1);

    if (!existing) {
      throw new NotFoundError('Branch not found');
    }

    const nextStatus = input.status ?? existing.status;
    const nextDefault = input.isDefault ?? existing.isDefault;

    if (nextDefault && nextStatus !== 'active') {
      throw new DomainError('Default branch must remain active', 400, 'DEFAULT_BRANCH_REQUIRED');
    }

    if (existing.isDefault && input.isDefault === false) {
      throw new DomainError('Promote another active branch to default instead of unsetting default', 400, 'DEFAULT_BRANCH_REQUIRED');
    }

    if (input.isDefault) {
      await tx.update(branches).set({ isDefault: false }).where(eq(branches.organizationId, orgId));
    }

    const [updated] = await tx.update(branches)
      .set({
        name: input.name ?? existing.name,
        phone: input.phone === undefined ? existing.phone : input.phone || null,
        address: input.address === undefined ? existing.address : input.address || null,
        isDefault: nextDefault,
        status: nextStatus,
      })
      .where(and(eq(branches.id, id), eq(branches.organizationId, orgId))).returning();

    return { branch: updated };
  });
}
