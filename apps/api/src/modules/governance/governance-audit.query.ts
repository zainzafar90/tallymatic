import { and, desc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import {
  auditLogs,
  orgMemberPolicies,
  users,
  withTenantTx,
  type TallymaticDb,
} from '@tallymatic/db';
import { ForbiddenError } from '../../infra/errors.js';
import type { ActorRole } from '../../infra/tenant-context.js';
import { isCostHiddenForActorTx } from '../pdf/pdf-access.helper.js';

export interface AuditLogActor {
  actorId?: string;
  actorRole: ActorRole;
  hideCostAndMargin?: boolean;
  permissions?: Record<string, string[]>;
}

export async function queryAuditLogs(
  db: TallymaticDb,
  params: {
    organizationId: string;
    entityType?: string;
    eventType?: string;
    fromDate?: string;
    toDate?: string;
    limit?: number;
    offset?: number;
    actor?: AuditLogActor;
  }
) {
  return withTenantTx(
    db,
    params.organizationId,
    async (tx) => {
      if (params.actor) {
        const hideCostPolicy = await isCostHiddenForActorTx(
          tx,
          params.organizationId,
          params.actor.actorId,
          params.actor.actorRole,
          params.actor.permissions
        );
        const hideCost = Boolean(params.actor.hideCostAndMargin || hideCostPolicy);
        const canAudit =
          params.actor.actorRole === 'owner' ||
          (params.actor.permissions !== undefined
            ? Boolean(params.actor.permissions.audit_log?.includes('view'))
            : params.actor.actorRole === 'manager');

        if (!canAudit || hideCost) {
          throw new ForbiddenError('Activity history requires audit_log:view and cost visibility');
        }
      }

      const conds = [eq(auditLogs.organizationId, params.organizationId)];

      if (params.entityType) {
        conds.push(eq(auditLogs.entityType, params.entityType));
      }

      if (params.eventType) {
        conds.push(eq(auditLogs.eventType, params.eventType));
      }

      if (params.fromDate) {
        conds.push(gte(auditLogs.createdAt, new Date(`${params.fromDate}T00:00:00.000Z`)));
      }

      if (params.toDate) {
        conds.push(lte(auditLogs.createdAt, new Date(`${params.toDate}T23:59:59.999Z`)));
      }

      const limit = Math.min(Math.max(params.limit ?? 50, 1), 500);
      const offset = Math.max(params.offset ?? 0, 0);
      const [rows, policyRows, [countRow]] = await Promise.all([
        tx.select().from(auditLogs).where(and(...conds)).orderBy(desc(auditLogs.createdAt), desc(auditLogs.id)).limit(limit).offset(offset),
        tx.select({ userId: orgMemberPolicies.userId }).from(orgMemberPolicies),
        tx.select({ cnt: sql<number>`COUNT(*)::int` }).from(auditLogs).where(and(...conds)),
      ]);

      const ids = [...new Set(policyRows.map((p) => p.userId))];
      const userRows = ids.length > 0
        ? await tx.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, ids))
        : [];
      const userById = new Map(userRows.map((u) => [u.id, u.name]));

      return {
        total: countRow?.cnt ?? rows.length,
        rows: rows.map((r) => ({
          id: r.id,
          eventType: r.eventType,
          entityType: r.entityType,
          entityId: r.entityId,
          actorName: r.actorId ? (userById.get(r.actorId) ?? 'Staff') : 'System',
          diffJson: r.diffJson,
          createdAt: r.createdAt.toISOString(),
        })),
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}
