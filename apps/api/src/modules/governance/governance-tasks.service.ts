import { and, asc, desc, eq, gte, inArray, lte } from 'drizzle-orm';
import {
  approvalRequests,
  auditLogs,
  orgMemberPolicies,
  roles,
  tasks,
  users,
  withTenantTx,
  type TallymaticDb,
} from '@tallymatic/db';
import type { UpdateTaskStatusInput } from '@tallymatic/shared';
import { DomainError, NotFoundError } from '../../infra/errors.js';
import { todayIsoDate } from '../../infra/tenant-context.js';

export async function getTasksWorkspace(db: TallymaticDb, organizationId: string) {
  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const [taskRows, approvalRows, policyRows, roleRows] = await Promise.all([
        tx.select().from(tasks).orderBy(asc(tasks.dueDate), desc(tasks.createdAt)).limit(100),
        tx.select().from(approvalRequests).orderBy(desc(approvalRequests.createdAt)).limit(50),
        tx.select().from(orgMemberPolicies).orderBy(asc(orgMemberPolicies.createdAt)),
        tx.select({ id: roles.id, name: roles.name }).from(roles),
      ]);

      const memberIds = [...new Set(policyRows.map((p) => p.userId))];
      const userRows = memberIds.length > 0
        ? await tx.select({ id: users.id, name: users.name, email: users.email }).from(users).where(inArray(users.id, memberIds))
        : [];
      const userById = new Map(userRows.map((u) => [u.id, u]));
      const roleById = new Map(roleRows.map((r) => [r.id, r.name]));

      return {
        today: todayIsoDate(),
        members: policyRows.filter((p) => p.status === 'active').map((p) => ({
          userId: p.userId,
          name: userById.get(p.userId)?.name ?? 'Team Member',
          roleName: roleById.get(p.roleId) ?? 'Member',
        })),
        tasks: taskRows.map((t) => ({
          id: t.id,
          title: t.title,
          description: t.description,
          assigneeId: t.assigneeId,
          assigneeName: t.assigneeId ? (userById.get(t.assigneeId)?.name ?? 'Assigned') : 'Unassigned',
          dueDate: t.dueDate,
          status: t.status,
          createdAt: t.createdAt.toISOString(),
        })),
        approvals: approvalRows.map((a) => ({
          id: a.id,
          entityType: a.entityType,
          entityId: a.entityId,
          status: a.status,
          notes: a.notes,
          requestedByName: a.requestedBy ? (userById.get(a.requestedBy)?.name ?? 'Staff') : 'System',
          decidedByName: a.decidedBy ? (userById.get(a.decidedBy)?.name ?? 'Manager') : null,
          createdAt: a.createdAt.toISOString(),
        })),
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}

export async function updateTask(
  db: TallymaticDb,
  input: UpdateTaskStatusInput & { organizationId: string; taskId: string; actorId?: string }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    if (input.assigneeId) {
      const [member] = await tx
        .select({ id: orgMemberPolicies.id })
        .from(orgMemberPolicies)
        .where(and(eq(orgMemberPolicies.organizationId, input.organizationId), eq(orgMemberPolicies.userId, input.assigneeId)))
        .limit(1);

      if (!member) {
        throw new DomainError('Task assignee is not a member of this organization', 400, 'INVALID_TASK_ASSIGNEE');
      }
    }

    const patch: Partial<typeof tasks.$inferInsert> = {};

    if (input.status !== undefined) {
      patch.status = input.status;
    }

    if (input.title !== undefined) {
      patch.title = input.title;
    }

    if (input.description !== undefined) {
      patch.description = input.description;
    }

    if (input.assigneeId !== undefined) {
      patch.assigneeId = input.assigneeId;
    }

    if (input.dueDate !== undefined) {
      patch.dueDate = input.dueDate;
    }

    const [updated] = await tx
      .update(tasks)
      .set(patch)
      .where(and(eq(tasks.id, input.taskId), eq(tasks.organizationId, input.organizationId)))
      .returning();

    if (!updated) {
      throw new NotFoundError('Task not found');
    }

    await tx.insert(auditLogs).values({
      organizationId: input.organizationId,
      actorId: input.actorId,
      eventType: 'update',
      entityType: 'task',
      entityId: updated.id,
      diffJson: patch,
    });

    return { task: { id: updated.id, title: updated.title, status: updated.status, dueDate: updated.dueDate } };
  });
}

export async function deleteTask(
  db: TallymaticDb,
  params: { organizationId: string; taskId: string; actorId?: string }
) {
  return withTenantTx(db, params.organizationId, async (tx) => {
    const [deleted] = await tx
      .delete(tasks)
      .where(and(eq(tasks.id, params.taskId), eq(tasks.organizationId, params.organizationId)))
      .returning({ id: tasks.id, title: tasks.title });

    if (!deleted) {
      throw new NotFoundError('Task not found');
    }

    await tx.insert(auditLogs).values({
      organizationId: params.organizationId,
      actorId: params.actorId,
      eventType: 'delete',
      entityType: 'task',
      entityId: deleted.id,
      diffJson: { title: deleted.title },
    });

    return { deleted: true, taskId: deleted.id };
  });
}

export async function queryAuditLogs(
  db: TallymaticDb,
  params: { organizationId: string; entityType?: string; eventType?: string; fromDate?: string; toDate?: string }
) {
  return withTenantTx(
    db,
    params.organizationId,
    async (tx) => {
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

      const [rows, policyRows] = await Promise.all([
        tx.select().from(auditLogs).where(and(...conds)).orderBy(desc(auditLogs.createdAt)).limit(150),
        tx.select({ userId: orgMemberPolicies.userId }).from(orgMemberPolicies),
      ]);

      const ids = [...new Set(policyRows.map((p) => p.userId))];
      const userRows = ids.length > 0
        ? await tx.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, ids))
        : [];
      const userById = new Map(userRows.map((u) => [u.id, u.name]));

      return {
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
