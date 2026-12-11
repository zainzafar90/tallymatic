import { and, eq, isNull, ne, sql } from 'drizzle-orm';
import { categories, withTenantTx, type TezAccountDb, type TezAccountTx } from '@tezaccount/db';
import {
  MAX_CATEGORY_DEPTH,
  type CreateCategoryInput,
  type UpdateCategoryInput,
} from '@tezaccount/shared';
import { DomainError, NotFoundError } from '../../infra/errors.js';

export { applyFlatCategorySplits } from './category-split.service.js';

function parentMatchClause(parentId: string | null) {
  return parentId === null ? isNull(categories.parentId) : eq(categories.parentId, parentId);
}

async function assertUniqueSiblingNameTx(
  tx: TezAccountTx,
  orgId: string,
  parentId: string | null,
  name: string,
  excludeId?: string
) {
  const clauses = [
    eq(categories.organizationId, orgId),
    parentMatchClause(parentId),
    sql`LOWER(${categories.name}) = LOWER(${name})`,
  ];

  if (excludeId) {
    clauses.push(ne(categories.id, excludeId));
  }

  const [dup] = await tx.select({ id: categories.id }).from(categories).where(and(...clauses)).limit(1);

  if (dup) {
    throw new DomainError(`Category "${name}" already exists under this parent`, 409, 'DUPLICATE_CATEGORY');
  }
}

async function loadActiveParentTx(tx: TezAccountTx, orgId: string, parentId: string) {
  const [parent] = await tx
    .select()
    .from(categories)
    .where(and(eq(categories.id, parentId), eq(categories.organizationId, orgId)))
    .limit(1);

  if (!parent) {
    throw new NotFoundError('Parent category not found');
  }

  if (parent.status !== 'active') {
    throw new DomainError(`Parent category "${parent.name}" is archived`, 400, 'ARCHIVED_CATEGORY');
  }

  return parent;
}

export async function createCategory(db: TezAccountDb, orgId: string, input: CreateCategoryInput) {
  return withTenantTx(db, orgId, async (tx) => {
    const parentId = input.parentId ?? null;

    if (parentId) {
      const parent = await loadActiveParentTx(tx, orgId, parentId);

      if (parent.depth >= MAX_CATEGORY_DEPTH) {
        throw new DomainError(`Category hierarchy cannot exceed ${MAX_CATEGORY_DEPTH} levels`, 400, 'CATEGORY_MAX_DEPTH');
      }
    }

    await assertUniqueSiblingNameTx(tx, orgId, parentId, input.name);

    const [created] = await tx
      .insert(categories)
      .values({ organizationId: orgId, parentId, name: input.name })
      .returning();

    return { category: created };
  });
}

export async function updateCategory(db: TezAccountDb, orgId: string, id: string, input: UpdateCategoryInput) {
  return withTenantTx(db, orgId, async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`cat_tree:${orgId}`}))`);

    const [existing] = await tx
      .select()
      .from(categories)
      .where(and(eq(categories.id, id), eq(categories.organizationId, orgId)))
      .for('update');

    if (!existing) {
      throw new NotFoundError('Category not found');
    }

    const nextParentId = input.parentId === undefined ? existing.parentId : input.parentId;
    const nextName = input.name ?? existing.name;
    const parentChanged = nextParentId !== existing.parentId;
    const nameChanged = nextName.toLowerCase() !== existing.name.toLowerCase();

    if (parentChanged && nextParentId !== null) {
      if (nextParentId === id) {
        throw new DomainError('Category cannot be its own parent', 400, 'CATEGORY_CYCLE');
      }

      const parent = await loadActiveParentTx(tx, orgId, nextParentId);
      const existingPath = existing.path || `/${existing.id}/`;

      if (parent.path.startsWith(existingPath)) {
        throw new DomainError('Cannot move a category inside one of its own subcategories', 400, 'CATEGORY_CYCLE');
      }

      const [heightRow] = await tx
        .select({ h: sql<number>`COALESCE(MAX(${categories.depth}) - ${existing.depth}, 0)::int` })
        .from(categories)
        .where(and(eq(categories.organizationId, orgId), sql`${categories.path} LIKE ${`${existingPath}%`}`, ne(categories.id, id)));

      if (parent.depth + 1 + (heightRow?.h ?? 0) > MAX_CATEGORY_DEPTH) {
        throw new DomainError(`Moving here would exceed maximum depth of ${MAX_CATEGORY_DEPTH}`, 400, 'CATEGORY_MAX_DEPTH');
      }
    }

    if (nameChanged || parentChanged) {
      await assertUniqueSiblingNameTx(tx, orgId, nextParentId, nextName, id);
    }

    const patch: Partial<typeof categories.$inferInsert> = {};

    if (input.name !== undefined) {
      patch.name = input.name;
    }

    if (parentChanged) {
      patch.parentId = nextParentId;
    }

    if (input.status !== undefined) {
      patch.status = input.status;
    }

    if (Object.keys(patch).length === 0) {
      return { category: existing };
    }

    const [updated] = await tx
      .update(categories)
      .set(patch)
      .where(and(eq(categories.id, id), eq(categories.organizationId, orgId)))
      .returning();

    return { category: updated };
  });
}
