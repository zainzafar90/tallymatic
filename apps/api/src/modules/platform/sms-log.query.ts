import { and, desc, eq, sql } from 'drizzle-orm';
import { outboundMessages as messages, withTenantTx, type TezAccountDb } from '@tezaccount/db';
import { karachiPeriod } from '../../infra/karachi-period.js';

interface SmsFilters {
  recipient?: string;
  status?: string;
  fromDate?: string;
  toDate?: string;
  limit: number;
  offset: number;
}

export function querySmsLog(db: TezAccountDb, organizationId: string, filters: SmsFilters) {
  return withTenantTx(db, organizationId, async tx => {
    const scope = and(eq(messages.organizationId, organizationId), eq(messages.channel, 'sms'));
    const where = and(
      scope,
      karachiPeriod(messages.createdAt, filters),
      filters.status ? eq(messages.status, filters.status) : undefined,
      filters.recipient ? sql`strpos(lower(${messages.recipient}), lower(${filters.recipient})) > 0` : undefined
    );
    const statuses = await tx.selectDistinct({ status: messages.status }).from(messages).where(scope).orderBy(messages.status);
    const [count] = await tx.select({ total: sql<number>`count(*)::int` }).from(messages).where(where);
    const rows = await tx.select({
      id: messages.id, recipient: messages.recipient, status: messages.status,
      createdAt: messages.createdAt, sentAt: messages.sentAt,
    }).from(messages).where(where).orderBy(desc(messages.createdAt), messages.id).limit(filters.limit).offset(filters.offset);

    return {
      statuses: statuses.map(row => row.status),
      total: count?.total ?? 0,
      rows: rows.map(row => ({
        id: row.id, recipient: row.recipient, status: row.status,
        createdAt: row.createdAt.toISOString(), sentAt: row.sentAt?.toISOString() ?? null,
      })),
    };
  }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
}
