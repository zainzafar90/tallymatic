import { asc, desc, sql, type Column, type SQL } from 'drizzle-orm';

export type SortDirection = 'asc' | 'desc';

export function buildAllowlistedOrder<K extends string>(params: {
  map: Partial<Record<K, SQL | Column>>;
  sortBy: string | undefined;
  sortDir: SortDirection | undefined;
  fallback: SQL[];
  tieBreaker: Column;
}): SQL[] {
  const { map, sortBy, sortDir, fallback, tieBreaker } = params;

  if (!sortBy || !Object.prototype.hasOwnProperty.call(map, sortBy)) {
    return fallback;
  }

  const expr = map[sortBy as K];

  if (!expr) {
    return fallback;
  }

  const dir: SortDirection = sortDir === 'desc' ? 'desc' : 'asc';

  if (sortBy === 'date' && 'notNull' in expr && expr.notNull) {
    const order = dir === 'desc' ? desc : asc;

    return [order(expr), order(tieBreaker)];
  }

  return dir === 'desc'
    ? [sql`${expr} DESC NULLS LAST`, desc(tieBreaker)]
    : [sql`${expr} ASC NULLS LAST`, asc(tieBreaker)];
}
