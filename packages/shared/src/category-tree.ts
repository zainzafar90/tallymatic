export const MAX_CATEGORY_DEPTH = 8;

export interface FlatCategoryNode {
  id: string;
  name: string;
  parentId?: string | null;
  path?: string;
  depth?: number;
  status: string;
  productCount?: number;
  subtreeProductCount?: number;
  fullPathName?: string;
}

export interface OrderedCategoryNode extends FlatCategoryNode {
  parentId: string | null;
  path: string;
  depth: number;
  fullPathName: string;
  hasChildren: boolean;
}

export interface FlatCategorySplitSuggestion {
  categoryId: string;
  originalName: string;
  segments: string[];
  previewPath: string;
}

const DELIMITER_RE = /\s*:\s*|\s+-\s+/;

export function buildOrderedCategoryTree<T extends FlatCategoryNode>(items: readonly T[]): Array<T & OrderedCategoryNode> {
  const byId = new Map<string, T>();
  const childrenByParent = new Map<string | null, T[]>();

  for (const item of items) {
    byId.set(item.id, item);
  }

  for (const item of items) {
    const pid = item.parentId && byId.has(item.parentId) ? item.parentId : null;
    const list = childrenByParent.get(pid) ?? [];

    list.push(item);
    childrenByParent.set(pid, list);
  }

  for (const siblings of childrenByParent.values()) {
    siblings.sort((a, b) => a.name.localeCompare(b.name));
  }

  const ordered: Array<T & OrderedCategoryNode> = [];
  const visited = new Set<string>();

  function visit(parentId: string | null, ancestorNames: string[], depth: number) {
    const children = childrenByParent.get(parentId) ?? [];

    for (const child of children) {
      if (visited.has(child.id)) {
        continue;
      }

      visited.add(child.id);
      const nextNames = [...ancestorNames, child.name];
      const grandchildren = childrenByParent.get(child.id) ?? [];

      ordered.push({
        ...child,
        parentId,
        path: child.path || `/${child.id}/`,
        depth: child.depth ?? depth,
        fullPathName: nextNames.join(' › '),
        hasChildren: grandchildren.length > 0,
      });

      visit(child.id, nextNames, depth + 1);
    }
  }

  visit(null, [], 0);

  return ordered;
}

export function isCategoryDescendant(
  candidateParent: Pick<FlatCategoryNode, 'id' | 'path'>,
  node: Pick<FlatCategoryNode, 'id' | 'path'>
): boolean {
  if (candidateParent.id === node.id) {
    return true;
  }

  const nodePath = node.path || `/${node.id}/`;
  const candidatePath = candidateParent.path || `/${candidateParent.id}/`;

  return candidatePath.startsWith(nodePath);
}

export function suggestOctalCategorySplits(items: readonly FlatCategoryNode[]): FlatCategorySplitSuggestion[] {
  const suggestions: FlatCategorySplitSuggestion[] = [];

  for (const cat of items) {
    if (cat.parentId || cat.status !== 'active') {
      continue;
    }

    const parts = cat.name
      .split(DELIMITER_RE)
      .map((segment) => segment.trim())
      .filter((segment) => segment.length >= 2);

    if (parts.length < 2 || parts.length > 6) {
      continue;
    }

    suggestions.push({
      categoryId: cat.id,
      originalName: cat.name,
      segments: parts,
      previewPath: parts.join(' › '),
    });
  }

  return suggestions.sort((a, b) => a.originalName.localeCompare(b.originalName));
}
