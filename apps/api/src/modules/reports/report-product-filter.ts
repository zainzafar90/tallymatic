import { and, inArray } from 'drizzle-orm';
import { products, type TezAccountTx } from '@tezaccount/db';
import { resolveCategorySubtreeIdsTx } from '../masters/category-tree.helper.js';
import { matchesSelection, selectedValues } from './report-selection.js';
import type { ReportRunRequest } from './report-types.js';

export async function reportCategoryIdsTx(tx: TezAccountTx, req: ReportRunRequest) {
  const roots = selectedValues(req.categoryId, req.categoryIds);

  return roots && resolveCategorySubtreeIdsTx(tx, req.organizationId, roots);
}

export async function reportProductFilterTx(tx: TezAccountTx, req: ReportRunRequest) {
  const ids = await reportCategoryIdsTx(tx, req);

  return and(
    matchesSelection(products.id, req.productId, req.productIds),
    ids ? inArray(products.categoryId, ids) : undefined
  );
}
