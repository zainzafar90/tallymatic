import { and, sql, type Column } from 'drizzle-orm';

export function karachiPeriod(timestamp: Column, { fromDate, toDate }: { fromDate?: string; toDate?: string }) {
  return and(
    fromDate ? sql`${timestamp} >= ${fromDate}::date::timestamp at time zone 'Asia/Karachi'` : undefined,
    toDate ? sql`${timestamp} < (${toDate}::date + 1)::timestamp at time zone 'Asia/Karachi'` : undefined
  );
}
