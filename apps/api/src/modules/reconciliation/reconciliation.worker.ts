import { createHash } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type PgBoss from 'pg-boss';
import { organizations, type TezAccountDb } from '@tezaccount/db';
import { JOB_QUEUES } from '../../infra/jobs.js';
import { logError, logInfo, logWarn } from '../../infra/logger.js';
import { checks, reconcileOrganization } from './reconciliation.query.js';

const queue = JOB_QUEUES.ACCOUNTING_RECONCILIATION;

export async function runDailyReconciliation(adminDb: TezAccountDb, appDb: TezAccountDb) {
  const active = await adminDb.select({ id: organizations.id }).from(organizations)
    .where(eq(organizations.status, 'active'))
    .catch(() => {
      logError('reconciliation.failed', 'Could not enumerate active Organizations', undefined, { queue, errors: 1 });
      throw new Error('Organization scan failed');
    });
  const summary = {
    queue, organizations: active.length, failed: 0, errors: 0, unresolved: 0, unresolvedCredits: 0,
    journals: 0, receivables: 0, payables: 0, slices: 0, stock: 0, quarantine: 0,
  };

  const failures: { organizationHash: string; checks: string[] }[] = [];

  for (const { id } of active) {
    const failedChecks: string[] = [];

    try {
      const mismatches = await reconcileOrganization(appDb, id);

      if (mismatches.unresolvedCredits > 0) {
        summary.unresolved++;
        summary.unresolvedCredits += mismatches.unresolvedCredits;
      }

      for (const check of checks) {
        if (mismatches[check]) {
          summary[check]++;
          failedChecks.push(check);
        }
      }
    } catch {
      summary.errors++;
      failedChecks.push('tenant_read');
    }

    if (failedChecks.length) {
      summary.failed++;

      if (failures.length < 10) {
        failures.push({ organizationHash: createHash('sha256').update(id).digest('hex').slice(0, 16), checks: failedChecks });
      }
    }
  }

  if (summary.failed > 0) {
    logError('reconciliation.failed', 'Daily accounting reconciliation failed', undefined, { ...summary, failures });
    throw new Error('Daily accounting reconciliation failed');
  }

  if (summary.unresolved > 0) {
    logWarn('reconciliation.unresolved', 'Sales Credit attribution requires review', summary);
  } else {
    logInfo('reconciliation.completed', 'Daily accounting reconciliation passed', summary);
  }

  return summary;
}

export async function registerReconciliationWorker(
  boss: PgBoss,
  adminDb: TezAccountDb,
  appDb: TezAccountDb
): Promise<void> {
  await boss.work(queue, () => runDailyReconciliation(adminDb, appDb));
  await boss.schedule(queue, '15 3 * * *', {}, { tz: 'Asia/Karachi', retryLimit: 0, expireInSeconds: 3600 });
}
