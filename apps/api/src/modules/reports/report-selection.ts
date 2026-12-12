import { inArray, type SQLWrapper } from 'drizzle-orm';

export function selectedValues<T extends string>(single?: T, multiple?: T[]) {
  return multiple ?? (single ? [single] : undefined);
}

export function matchesSelection(column: SQLWrapper, single?: string, multiple?: string[]) {
  const selected = selectedValues(single, multiple);

  return selected ? inArray(column, selected) : undefined;
}
