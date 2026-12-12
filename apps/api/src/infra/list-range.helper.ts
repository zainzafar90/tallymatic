import { and, sql, type Column, type SQL } from 'drizzle-orm';
import { toMinor } from '@tezaccount/shared';
import { escapeLikeToken } from './pagination.helper.js';

export function listDocumentReference(column: Column, reference?: string) {
  return reference ? sql`LOWER(${column}) LIKE ${'%' + escapeLikeToken(reference.toLowerCase()) + '%'}` : undefined;
}

export function listAmountRange(column: Column | SQL, min?: string, max?: string): SQL | undefined {
  return and(
    min === undefined ? undefined : sql`${column} >= ${toMinor(min)}`,
    max === undefined ? undefined : sql`${column} <= ${toMinor(max)}`
  );
}

export function listNumberRange(column: Column | SQL, numberFrom?: string, numberTo?: string): SQL | undefined {
  const number = sql`upper(${column}) COLLATE "C"`;

  return and(
    numberFrom ? sql`${number} >= ${numberFrom.toUpperCase()}` : undefined,
    numberTo ? sql`${number} <= ${numberTo.toUpperCase()}` : undefined
  );
}
