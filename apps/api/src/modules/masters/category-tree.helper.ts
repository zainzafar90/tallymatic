import { and, eq, inArray, or, sql } from 'drizzle-orm';
import { categories, type TezAccountTx } from '@tezaccount/db';

export async function resolveCategorySubtreeIdsTx(
  tx: TezAccountTx,
  organizationId: string,
  requestedIds: readonly string[]
): Promise<string[]> {
  const uniqueIds = [...new Set(requestedIds.filter(Boolean))];

  if (uniqueIds.length === 0) {
    return [];
  }

  const roots = await tx
    .select({ id: categories.id, path: categories.path })
    .from(categories)
    .where(and(eq(categories.organizationId, organizationId), inArray(categories.id, uniqueIds)));

  if (roots.length === 0) {
    return uniqueIds;
  }

  const prefixClauses = roots
    .map((r) => r.path || `/${r.id}/`)
    .map((prefix) => sql`${categories.path} LIKE ${`${prefix}%`}`);

  const matches = await tx
    .select({ id: categories.id })
    .from(categories)
    .where(and(eq(categories.organizationId, organizationId), or(...prefixClauses)));

  if (matches.length === 0) {
    return uniqueIds;
  }

  return matches.map((m) => m.id);
}

export function computeSubtreeProductCounts(
  categoryRows: ReadonlyArray<{ id: string; path: string }>,
  directCountById: ReadonlyMap<string, number>
): Map<string, number> {
  const totals = new Map<string, number>();

  for (const row of categoryRows) {
    const direct = directCountById.get(row.id) ?? 0;

    if (direct === 0) {
      continue;
    }

    const segments = (row.path || `/${row.id}/`).split('/').filter(Boolean);

    for (const ancestorId of segments) {
      totals.set(ancestorId, (totals.get(ancestorId) ?? 0) + direct);
    }
  }

  return totals;
}
