import { buildOrderedCategoryTree } from '@tezaccount/shared';
import type { CategoryMasterDto } from './masters.types';

export function orderedCategoriesOf(categories: readonly CategoryMasterDto[]) {
  return buildOrderedCategoryTree(categories);
}

export function categoryOptionLabel(cat: Pick<CategoryMasterDto, 'name' | 'fullPathName'>): string {
  return cat.fullPathName || cat.name;
}
