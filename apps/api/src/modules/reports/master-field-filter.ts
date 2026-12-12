import { and, inArray, sql, type SQLWrapper } from 'drizzle-orm';
import type { ReportRunRequest } from './report-types.js';

export function masterFieldFilter(column: SQLWrapper, req: Pick<ReportRunRequest, 'masterFields'>) {
  return and(...(req.masterFields ?? []).map((values, index) =>
    values.length ? inArray(sql<string>`${column}[${index + 1}::int]`, values) : undefined
  ));
}
