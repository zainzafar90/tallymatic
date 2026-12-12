import { createHash } from 'node:crypto';
import { and, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { auditLogs, withTenantTx, type TezAccountDb, type TezAccountTx } from '@tezaccount/db';
import { DomainError, StateConflictError } from '../../infra/errors.js';
import type { AuthenticatedContext } from '../../infra/tenant-context.js';
import { printableChequeTx } from './cheque-print.query.js';

export const printRequestSchema = z.object({
  version: z.string().regex(/^[0-9a-f]{64}$/),
  expectedCount: z.number().int().nonnegative(),
  confirmReprint: z.boolean(),
  reason: z.string().trim().max(240).optional(),
}).strict();

const entityType = 'post_dated_cheque';
const eventType = 'print_requested';
const recentLimit = 3;

function chequeVersion(cheque: Awaited<ReturnType<typeof printableChequeTx>>) {
  return createHash('sha256').update(JSON.stringify(cheque)).digest('hex');
}

async function requestHistory(tx: TezAccountTx, organizationId: string, id: string) {
  const rows = await tx.select({
    total: sql<number>`count(*) over ()::int`,
    requestedAt: auditLogs.createdAt,
    reason: sql<string | null>`${auditLogs.diffJson}->>'reason'`,
  }).from(auditLogs).where(and(
    eq(auditLogs.organizationId, organizationId), eq(auditLogs.entityId, id),
    eq(auditLogs.entityType, entityType), eq(auditLogs.eventType, eventType),
  )).orderBy(desc(auditLogs.createdAt), desc(auditLogs.id)).limit(recentLimit);

  return {
    requestCount: rows[0]?.total ?? 0,
    recent: rows.map(({ requestedAt, reason }) => ({ requestedAt: requestedAt.toISOString(), reason })),
  };
}

export async function getChequePreview(db: TezAccountDb, actor: AuthenticatedContext, id: string, includeHistory: boolean) {
  return withTenantTx(db, actor.organizationId, async tx => {
    const cheque = await printableChequeTx(tx, actor, id, false);

    if (!includeHistory) {
      return cheque;
    }

    return { cheque, version: chequeVersion(cheque), ...await requestHistory(tx, actor.organizationId, id) };
  }, { accessMode: 'read only', isolationLevel: 'repeatable read' });
}

export async function requestChequePrint(
  db: TezAccountDb, actor: AuthenticatedContext, id: string, input: z.infer<typeof printRequestSchema>
) {
  const { organizationId, actorId } = actor;

  return withTenantTx(db, organizationId, async tx => {
    const cheque = await printableChequeTx(tx, actor, id, true);
    const version = chequeVersion(cheque);
    const { requestCount } = await requestHistory(tx, organizationId, id);

    if (version !== input.version || requestCount !== input.expectedCount) {
      throw new StateConflictError('Cheque details or print requests changed. Review the cheque again.');
    }

    if (requestCount > 0 && (!input.confirmReprint || !input.reason)) {
      throw new DomainError('Confirm the reprint and provide a reason.');
    }

    if (requestCount === 0 && (input.confirmReprint || input.reason)) {
      throw new DomainError('This is the first print request.');
    }

    await tx.insert(auditLogs).values({
      organizationId, actorId, entityType, entityId: id, eventType, createdAt: sql`clock_timestamp()`,
      diffJson: { requestNumber: requestCount + 1, reason: input.reason || null, version },
    });

    return { cheque, version, ...await requestHistory(tx, organizationId, id) };
  }, { isolationLevel: 'read committed' });
}
