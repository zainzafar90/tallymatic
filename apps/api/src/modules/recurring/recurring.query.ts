import { asc, desc, eq } from 'drizzle-orm';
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

export async function getRecurringOverview(
  db: TezAccountDb, organizationId: string, access: { templates: boolean; missed: boolean }
) {
  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const today = todayIsoDate();
      const tplRows = await tx.select({
        id: recurringTemplates.id, name: recurringTemplates.name, templateType: recurringTemplates.templateType,
        pattern: recurringTemplates.pattern, intervalCount: recurringTemplates.intervalCount, processAsDraft: recurringTemplates.processAsDraft,
        nextRunDate: recurringTemplates.nextRunDate, lastRunDate: recurringTemplates.lastRunDate, remainingOccurrences: recurringTemplates.remainingOccurrences,
        status: recurringTemplates.status, ordinalWeek: recurringTemplates.ordinalWeek, ordinalWeekday: recurringTemplates.ordinalWeekday, endDate: recurringTemplates.endDate,
      }).from(recurringTemplates).where(eq(recurringTemplates.organizationId, organizationId)).orderBy(asc(recurringTemplates.name), asc(recurringTemplates.id));
      const execRows = access.missed ? await tx.select({
        id: recurringExecutions.id, templateId: recurringExecutions.templateId, scheduledDate: recurringExecutions.scheduledDate,
        status: recurringExecutions.status, generatedVoucherNo: recurringExecutions.generatedVoucherNo, executedAt: recurringExecutions.executedAt,
      }).from(recurringExecutions).where(eq(recurringExecutions.organizationId, organizationId))
        .orderBy(desc(recurringExecutions.createdAt), desc(recurringExecutions.id)).limit(50) : [];
      const acctRows = access.templates ? await tx.select({
        code: accounts.code, name: accounts.name, category: accounts.category, status: accounts.status, isBankOrCash: accounts.isBankOrCash,
      }).from(accounts).orderBy(asc(accounts.code)) : [];
      const unitRows = access.templates ? await tx.select({
        id: businessUnits.id, code: businessUnits.code, name: businessUnits.name,
      }).from(businessUnits).orderBy(asc(businessUnits.priorityRank)) : [];
      const custRows = access.templates ? await tx.select({ id: customers.id, name: customers.businessName }).from(customers).orderBy(asc(customers.businessName)) : [];
      const prodRows = access.templates ? await tx.select({ id: products.id, name: products.name }).from(products).orderBy(asc(products.name)) : [];
      const tplNameById = new Map(tplRows.map((t) => [t.id, t.name]));

      const limit = 12;
      let moreDue = false;
      const missedQueue = (access.missed ? tplRows : [])
        .filter((t) => t.status === 'active' && t.nextRunDate && t.nextRunDate <= today)
        .flatMap((t) => {
          const dates = computeMissedScheduledDates({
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
            maxCount: limit + 1,
          });

          moreDue ||= dates.length > limit;

          return dates.slice(0, limit).map((scheduledDate) => ({
            pattern: t.pattern,
            next: t.nextRunDate === scheduledDate,
            templateId: t.id,
            templateName: t.name,
            templateType: t.templateType,
            scheduledDate,
            processAsDraft: t.processAsDraft,
          }));
        }).sort((a, b) => a.scheduledDate.localeCompare(b.scheduledDate));

      return {
        today,
        missedCount: missedQueue.length,
        moreDue,
        queueLimit: limit,
        missedQueue,
        templates: (access.templates ? tplRows : []).map((t) => ({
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
        businessUnits: unitRows,
        customers: custRows,
        products: prodRows,
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}
