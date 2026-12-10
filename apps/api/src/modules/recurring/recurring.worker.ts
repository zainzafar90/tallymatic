import { and, eq, lte } from 'drizzle-orm';
import type PgBoss from 'pg-boss';
import { computeMissedScheduledDates, type RecurrencePattern } from '@tallymatic/accounting-core';
import { recurringTemplates, type TallymaticDb } from '@tallymatic/db';
import { JOB_QUEUES } from '../../infra/jobs.js';
import { logError } from '../../infra/logger.js';
import { todayIsoDate } from '../../infra/tenant-context.js';
import { executeRecurringTemplate } from './recurring-executor.service.js';

export interface RecurrenceJobPayload {
  organizationId: string;
  templateId: string;
  scheduledDate?: string;
}

async function enqueueDueTemplates(boss: PgBoss, adminDb: TallymaticDb): Promise<void> {
  const today = todayIsoDate();
  const due = await adminDb
    .select()
    .from(recurringTemplates)
    .where(and(eq(recurringTemplates.status, 'active'), lte(recurringTemplates.nextRunDate, today)));

  for (const tpl of due) {
    const dates = computeMissedScheduledDates({
      nextRunDate: tpl.nextRunDate,
      asOfDate: today,
      rule: {
        pattern: tpl.pattern as RecurrencePattern,
        intervalCount: tpl.intervalCount,
        ordinalWeek: tpl.ordinalWeek,
        ordinalWeekday: tpl.ordinalWeekday,
        endDate: tpl.endDate,
        remainingOccurrences: tpl.remainingOccurrences,
      },
      maxCount: 12,
    });

    for (const scheduledDate of dates) {
      await boss.send(
        JOB_QUEUES.RECURRENCE_EXECUTE,
        { organizationId: tpl.organizationId, templateId: tpl.id, scheduledDate },
        { singletonKey: `${tpl.organizationId}:${tpl.id}:${scheduledDate}` }
      );
    }
  }
}

/* Registers pg-boss scanner and tenant-safe recurring executor */
export async function registerRecurringWorker(
  boss: PgBoss,
  adminDb: TallymaticDb,
  appDb: TallymaticDb
): Promise<void> {
  boss.on('error', (err) => {
    logError('worker.queue_error', 'pg-boss queue error', err, { queue: JOB_QUEUES.RECURRENCE_EXECUTE });
  });

  await boss.work(JOB_QUEUES.RECURRENCE_SCAN, async () => {
    try {
      await enqueueDueTemplates(boss, adminDb);
    } catch (err) {
      logError('worker.job_failed', 'Recurring schedule scan failed', err, { queue: JOB_QUEUES.RECURRENCE_SCAN });
      throw err;
    }
  });

  await boss.work<RecurrenceJobPayload>(JOB_QUEUES.RECURRENCE_EXECUTE, async (jobs) => {
    for (const job of jobs) {
      const data = job.data;

      if (!data?.organizationId || !data?.templateId) {
        continue;
      }

      try {
        await executeRecurringTemplate(appDb, {
          organizationId: data.organizationId,
          templateId: data.templateId,
          scheduledDate: data.scheduledDate,
        });
      } catch (err) {
        logError('worker.job_failed', 'Recurring template execution failed', err, {
          queue: JOB_QUEUES.RECURRENCE_EXECUTE,
          jobId: job.id,
          organizationId: data.organizationId,
          templateId: data.templateId,
          scheduledDate: data.scheduledDate,
        });
        throw err;
      }
    }
  });

  await boss.schedule(JOB_QUEUES.RECURRENCE_SCAN, '*/15 * * * *', {}, { tz: 'Asia/Karachi' });
  await enqueueDueTemplates(boss, adminDb);
}
