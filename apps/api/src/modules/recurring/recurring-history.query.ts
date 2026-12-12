import { and, count, desc, eq, or, sql } from 'drizzle-orm';
import { recurringExecutions as runs, recurringTemplates as templates, withTenantTx, type TezAccountDb } from '@tezaccount/db';

type Filters = {
  limit: number;
  offset: number;
  q?: string;
  status?: 'draft_created' | 'posted';
};

export function getRecurringHistory(db: TezAccountDb, organizationId: string, filters: Filters) {
  return withTenantTx(db, organizationId, async tx => {
    const link = and(eq(runs.templateId, templates.id), eq(templates.organizationId, organizationId));
    const where = and(
      eq(runs.organizationId, organizationId),
      filters.status && eq(runs.status, filters.status),
      filters.q ? or(
        sql`strpos(lower(${templates.name}), lower(${filters.q})) > 0`,
        sql`strpos(lower(${runs.generatedVoucherNo}), lower(${filters.q})) > 0`,
        sql`strpos(${runs.scheduledDate}, ${filters.q}) > 0`
      ) : undefined
    );
    const [summary] = await tx.select({ total: count() }).from(runs).innerJoin(templates, link).where(where);
    const rows = await tx.select({
      id: runs.id, templateId: templates.id, templateName: templates.name,
      templateType: templates.templateType, pattern: templates.pattern,
      scheduledDate: runs.scheduledDate, executedAt: runs.executedAt,
      status: runs.status, generatedVoucherNo: runs.generatedVoucherNo,
    }).from(runs).innerJoin(templates, link).where(where)
      .orderBy(desc(runs.createdAt), desc(runs.id)).limit(filters.limit).offset(filters.offset);

    return {
      total: summary?.total ?? 0,
      rows: rows.map(row => ({
        id: row.id, templateId: row.templateId, templateName: row.templateName,
        templateType: row.templateType, pattern: row.pattern, scheduledDate: row.scheduledDate,
        executedAt: row.executedAt?.toISOString() ?? null, status: row.status, generatedVoucherNo: row.generatedVoucherNo,
      })),
    };
  }, { accessMode: 'read only', isolationLevel: 'repeatable read' });
}
