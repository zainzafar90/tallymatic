import { and, eq, isNull, ne, sql } from 'drizzle-orm';
import { categories, products, withTenantTx, type TezAccountDb } from '@tezaccount/db';
import type { SplitFlatCategoriesInput } from '@tezaccount/shared';
import { DomainError } from '../../infra/errors.js';

function assertActiveDestination(row: { status: string; name: string } | undefined) {
  if (row && row.status !== 'active') {
    throw new DomainError(`Category "${row.name}" is archived`, 400, 'ARCHIVED_CATEGORY');
  }
}

function parentMatchClause(parentId: string | null) {
  return parentId === null ? isNull(categories.parentId) : eq(categories.parentId, parentId);
}

export async function applyFlatCategorySplits(db: TezAccountDb, orgId: string, input: SplitFlatCategoriesInput) {
  return withTenantTx(db, orgId, async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`cat_tree:${orgId}`}))`);

    let splitCount = 0;
    let createdParents = 0;

    for (const item of input.items) {
      const [target] = await tx
        .select()
        .from(categories)
        .where(and(eq(categories.id, item.categoryId), eq(categories.organizationId, orgId)))
        .limit(1);

      if (!target || target.parentId !== null || target.status !== 'active') {
        throw new DomainError('Category changed since preview. Refresh the list.', 409, 'CATEGORY_SPLIT_CONFLICT');
      }

      let currentParentId: string | null = null;
      const ancestorSegments = item.segments.slice(0, -1);
      const leafName = item.segments[item.segments.length - 1] ?? target.name;

      for (const seg of ancestorSegments) {
        const [found] = await tx
          .select({ id: categories.id, status: categories.status, name: categories.name })
          .from(categories)
          .where(and(eq(categories.organizationId, orgId), parentMatchClause(currentParentId), sql`LOWER(${categories.name}) = LOWER(${seg})`))
          .limit(1);

        assertActiveDestination(found);

        if (found) {
          currentParentId = found.id;
        } else {
          const inserted: Array<{ id: string }> = await tx
            .insert(categories)
            .values({ organizationId: orgId, parentId: currentParentId, name: seg })
            .returning({ id: categories.id });
          const created = inserted[0];

          if (created) {
            currentParentId = created.id;
            createdParents += 1;
          }
        }
      }

      if (!currentParentId || currentParentId === target.id) {
        throw new DomainError('Cannot split a category into itself', 400, 'CATEGORY_CYCLE');
      }

      const [existingLeaf] = await tx
        .select({ id: categories.id, status: categories.status, name: categories.name })
        .from(categories)
        .where(
          and(
            eq(categories.organizationId, orgId),
            eq(categories.parentId, currentParentId),
            sql`LOWER(${categories.name}) = LOWER(${leafName})`,
            ne(categories.id, target.id)
          )
        )
        .limit(1);

      assertActiveDestination(existingLeaf);

      if (existingLeaf) {
        await tx
          .update(products)
          .set({ categoryId: existingLeaf.id })
          .where(and(eq(products.organizationId, orgId), eq(products.categoryId, target.id)));
        await tx
          .update(categories)
          .set({ status: 'inactive' })
          .where(and(eq(categories.id, target.id), eq(categories.organizationId, orgId)));
      } else {
        await tx
          .update(categories)
          .set({ name: leafName, parentId: currentParentId })
          .where(and(eq(categories.id, target.id), eq(categories.organizationId, orgId)));
      }

      splitCount += 1;
    }

    return { splitCount, createdParents };
  });
}
