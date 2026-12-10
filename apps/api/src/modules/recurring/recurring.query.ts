import { asc, desc } from 'drizzle-orm';
import { computeMissedScheduledDates, type RecurrencePattern } from '@tezaccount/accounting-core';
import {
  accounts,
  businessUnits,
  customers,
  products,
  recurringExecutions,
  recurringTemplates,
  withTenantTx,
  type TezAccountDb,
} from '@tezaccount/db';
import { todayIsoDate } from '../../infra/tenant-context.js';

export async function getRecurringOverview(db: TezAccountDb, organizationId: string) {
  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const today = todayIsoDate();
      const [tplRows, execRows, acctRows, unitRows, custRows, prodRows] = await Promise.all([
        tx.select().from(recurringTemplates).orderBy(asc(recurringTemplates.name)),
        tx.select().from(recurringExecutions).orderBy(desc(recurringExecutions.createdAt)).limit(50),
        tx.select().from(accounts).orderBy(asc(accounts.code)),
        tx.select().from(businessUnits).orderBy(asc(businessUnits.priorityRank)),
        tx.select().from(customers).orderBy(asc(customers.businessName)),
        tx.select().from(products).orderBy(asc(products.name)),
      ]);
      const tplNameById = new Map(tplRows.map((t) => [t.id, t.name]));

      const missedQueue = tplRows
        .filter((t) => t.status === 'active' && t.nextRunDate && t.nextRunDate <= today)
        .flatMap((t) =>
          computeMissedScheduledDates({
            nextRunDate: t.nextRunDate,
            asOfDate: today,
            rule: {
              pattern: t.pattern as RecurrencePattern,
              intervalCount: t.intervalCount,
              ordinalWeek: t.ordinalWeek,
              ordinalWeekday: t.ordinalWeekday,
              endDate: t.endDate,
              remainingOccurrences: t.remainingOccurrences,
            },
            maxCount: 12,
          }).map((scheduledDate) => ({
            templateId: t.id,
            templateName: t.name,
            templateType: t.templateType,
            scheduledDate,
            processAsDraft: t.processAsDraft,
          }))
        );

      return {
        today,
        missedCount: missedQueue.length,
        missedQueue,
        templates: tplRows.map((t) => ({
          id: t.id,
          name: t.name,
          templateType: t.templateType,
          processAsDraft: t.processAsDraft,
          pattern: t.pattern,
          intervalCount: t.intervalCount,
          nextRunDate: t.nextRunDate,
          lastRunDate: t.lastRunDate,
          remainingOccurrences: t.remainingOccurrences,
          status: t.status,
        })),
        executions: execRows.map((e) => ({
          id: e.id,
          templateName: tplNameById.get(e.templateId) ?? 'Template',
          scheduledDate: e.scheduledDate,
          status: e.status,
          generatedVoucherNo: e.generatedVoucherNo,
          executedAt: e.executedAt?.toISOString() ?? null,
        })),
        expenseAccounts: acctRows.filter((a) => a.category === 'expense' && a.status === 'active').map((a) => ({ code: a.code, name: a.name })),
        bankAccounts: acctRows.filter((a) => a.isBankOrCash && a.status === 'active').map((a) => ({ code: a.code, name: a.name })),
        businessUnits: unitRows.map((u) => ({ id: u.id, code: u.code, name: u.name })),
        customers: custRows.map((c) => ({ id: c.id, name: c.businessName })),
        products: prodRows.map((p) => ({ id: p.id, name: p.name })),
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}
