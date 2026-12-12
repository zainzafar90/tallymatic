import PgBoss from 'pg-boss';

export const JOB_QUEUES = {
  TENANT_BACKUP_EXPORT: 'backup.tenant-export',
  RECURRENCE_SCAN: 'recurrence.scan',
  RECURRENCE_EXECUTE: 'recurrence.execute',
  ACCOUNTING_RECONCILIATION: 'accounting.reconciliation',
  REPORT_SCHEDULED_EMAIL: 'reports.scheduled-email',
  FBR_FISCAL_SUBMIT: 'fiscal.fbr-submit',
  NOTIFICATION_DISPATCH: 'notifications.whatsapp-sms',
} as const;

export type JobQueueName = (typeof JOB_QUEUES)[keyof typeof JOB_QUEUES];

export async function createJobQueue(connectionString: string): Promise<PgBoss> {
  const boss = new PgBoss({
    connectionString,
    schema: 'pgboss',
  });

  await boss.start();

  for (const queue of Object.values(JOB_QUEUES)) {
    await boss.createQueue(queue);
  }

  return boss;
}
