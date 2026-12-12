import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { auditLogs, orgMemberPolicies, users, withTenantTx, type TezAccountDb, type TezAccountTx } from '@tezaccount/db';
import { ForbiddenError } from '../../infra/errors.js';
import { karachiPeriod } from '../../infra/karachi-period.js';
import { isCostHiddenForActorTx, type CostActorContext } from '../pdf/pdf-access.helper.js';

interface AuditFilters {
  organizationId: string;
  auditUserId?: string;
  auditType?: string;
  auditEntityType?: string;
  fromDate?: string;
  toDate?: string;
}

export async function assertAuditAccess(tx: TezAccountTx, organizationId: string, actor: CostActorContext) {
  const hideCost = await isCostHiddenForActorTx(
    tx, organizationId, actor.actorId, actor.actorRole, actor.permissions, actor.hideCostAndMargin
  );
  const canAudit = actor.actorRole === 'owner' ||
    (actor.permissions !== undefined ? Boolean(actor.permissions.audit_log?.includes('view')) : actor.actorRole === 'manager');

  if (!canAudit || hideCost) {
    throw new ForbiddenError('Activity history requires audit_log:view and cost visibility');
  }
}

export function auditConditions(filters: AuditFilters) {
  const { organizationId, auditUserId, auditType, auditEntityType } = filters;
  const byUser = auditUserId === 'system' ? isNull(auditLogs.actorId) : eq(auditLogs.actorId, auditUserId ?? '');

  return and(
    eq(auditLogs.organizationId, organizationId),
    auditUserId ? byUser : undefined,
    auditType ? eq(auditLogs.eventType, auditType) : undefined,
    auditEntityType ? eq(auditLogs.entityType, auditEntityType) : undefined,
    karachiPeriod(auditLogs.createdAt, filters)
  );
}

export const auditMember = and(
  eq(orgMemberPolicies.organizationId, auditLogs.organizationId),
  eq(orgMemberPolicies.userId, auditLogs.actorId)
);

export async function queryAuditOptions(db: TezAccountDb, organizationId: string, actor: CostActorContext) {
  return withTenantTx(db, organizationId, async tx => {
    await assertAuditAccess(tx, organizationId, actor);

    const tenant = eq(auditLogs.organizationId, organizationId);
    const records = await tx.selectDistinct({ type: auditLogs.eventType, entity: auditLogs.entityType }).from(auditLogs).where(tenant);
    const actors = await tx.selectDistinct({ id: auditLogs.actorId, name: users.name }).from(auditLogs)
      .leftJoin(orgMemberPolicies, auditMember).leftJoin(users, eq(users.id, orgMemberPolicies.userId))
      .where(tenant).orderBy(users.name, auditLogs.actorId);

    return {
      types: [...new Set(records.map(r => r.type))].sort(),
      entities: [...new Set(records.map(r => r.entity))].sort(),
      users: actors.map(a => ({ id: a.id ?? 'system', name: a.name })),
    };
  }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
}

export async function queryAuditLogs(
  db: TezAccountDb,
  params: AuditFilters & { actor: CostActorContext; limit?: number; offset?: number }
) {
  return withTenantTx(db, params.organizationId, async tx => {
    await assertAuditAccess(tx, params.organizationId, params.actor);

    const where = auditConditions(params);
    const limit = Math.min(Math.max(params.limit ?? 50, 1), 500);
    const offset = Math.max(params.offset ?? 0, 0);
    const rows = await tx.select({
      id: auditLogs.id, eventType: auditLogs.eventType, entityType: auditLogs.entityType, entityId: auditLogs.entityId,
      actorId: auditLogs.actorId, name: users.name, diffJson: auditLogs.diffJson, createdAt: auditLogs.createdAt,
    }).from(auditLogs).leftJoin(orgMemberPolicies, auditMember).leftJoin(users, eq(users.id, orgMemberPolicies.userId))
      .where(where).orderBy(desc(auditLogs.createdAt), auditLogs.id).limit(limit).offset(offset);
    const [count] = await tx.select({ total: sql<number>`COUNT(*)::int` }).from(auditLogs).where(where);

    return {
      total: count?.total ?? rows.length,
      rows: rows.map(r => ({
        id: r.id,
        eventType: r.eventType,
        entityType: r.entityType,
        entityId: r.entityId,
        actorName: r.name ?? r.actorId ?? 'System',
        diffJson: r.diffJson,
        createdAt: r.createdAt.toISOString(),
      })),
    };
  }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
}
