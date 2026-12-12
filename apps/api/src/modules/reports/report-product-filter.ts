import { and, eq, inArray } from 'drizzle-orm';
import { products, type TezAccountTx } from '@tezaccount/db';
import { resolveCategorySubtreeIdsTx } from '../masters/category-tree.helper.js';
import type { ReportRunRequest } from './report-types.js';

export async function reportProductFilterTx(tx: TezAccountTx, req: ReportRunRequest) {
  const ids = req.categoryId && await resolveCategorySubtreeIdsTx(tx, req.organizationId, [req.categoryId]);

  return and(
    req.productId ? eq(products.id, req.productId) : undefined,
    ids ? inArray(products.categoryId, ids) : undefined
  );
}
