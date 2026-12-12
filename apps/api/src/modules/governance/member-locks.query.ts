import { and, count, desc, eq, sql } from 'drizzle-orm';
import { auditLogs, withTenantTx, type TezAccountDb } from '@tezaccount/db';
import { memberLockFields, type MemberLockRecord } from '@tezaccount/shared';
import type { AuthenticatedContext } from '../../infra/tenant-context.js';
import { assertAuditAccess } from './governance-audit.query.js';

export function memberLockHistory(
  db: TezAccountDb, actor: AuthenticatedContext, filters: { offset: number; policyId?: string }
) {
  const { organizationId } = actor;
  const where = and(
    eq(auditLogs.organizationId, organizationId),
    eq(auditLogs.entityType, 'org_member_policy'),
    filters.policyId ? eq(auditLogs.entityId, filters.policyId) : undefined,
    sql`${auditLogs.diffJson}->>'lockMode' in ('none','fixed_date','rolling_days')`,
    sql`${auditLogs.diffJson}->>'lockChanged' is distinct from 'false'`
  );

  return withTenantTx(db, organizationId, async tx => {
    await assertAuditAccess(tx, organizationId, actor);

    const [total] = await tx.select({ value: count() }).from(auditLogs).where(where);
    const records = await tx.select({
      id: auditLogs.id, actorId: auditLogs.actorId, policyId: auditLogs.entityId,
      createdAt: auditLogs.createdAt, diff: auditLogs.diffJson,
    }).from(auditLogs).where(where).orderBy(desc(auditLogs.createdAt), auditLogs.id)
      .limit(20).offset(filters.offset);
    const rows: MemberLockRecord[] = records.map(record => {
      const diff = record.diff as Record<string, unknown>;
      const after = memberLockFields.safeParse(diff);
      const before = memberLockFields.safeParse(diff.previousLock);

      return {
        id: record.id, actorId: record.actorId, policyId: record.policyId, createdAt: record.createdAt.toISOString(),
        after: after.data ?? null, before: before.data ?? null, snapshot: diff.lockChanged !== true,
      };
    });

    return { rows, total: total?.value ?? 0 };
  }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
}
