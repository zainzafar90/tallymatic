import { and, eq } from 'drizzle-orm';
import {
  approvalRequests,
  auditLogs,
  orgMemberPolicies,
  tasks,
  withTenantTx,
  type TallymaticDb,
} from '@tallymatic/db';
import type {
  CreateApprovalRequestInput,
  CreateTaskInput,
  DecideApprovalInput,
  UpdateTaskStatusInput,
} from '@tallymatic/shared';
import { DomainError, ForbiddenError, NotFoundError, StateConflictError } from '../../infra/errors.js';

export async function createApprovalRequest(
  db: TallymaticDb,
  input: CreateApprovalRequestInput & { organizationId: string; actorId?: string }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const [existingPending] = await tx
      .select({ id: approvalRequests.id })
      .from(approvalRequests)
      .where(
        and(
          eq(approvalRequests.organizationId, input.organizationId),
          eq(approvalRequests.entityType, input.entityType),
          eq(approvalRequests.entityId, input.entityId),
          eq(approvalRequests.status, 'pending')
        )
      )
      .limit(1);

    if (existingPending) {
      throw new StateConflictError('A pending approval request already exists for this entity', 'PENDING_APPROVAL_EXISTS');
    }

    const [req] = await tx
      .insert(approvalRequests)
      .values({
        organizationId: input.organizationId,
        entityType: input.entityType,
        entityId: input.entityId,
        requestedBy: input.actorId,
        status: 'pending',
        notes: input.notes ?? null,
      })
      .returning();

    if (!req) {
      throw new DomainError('Failed to create approval request', 500, 'APPROVAL_CREATE_FAILED');
    }

    await tx.insert(auditLogs).values({
      organizationId: input.organizationId,
      actorId: input.actorId,
      eventType: 'request_approval',
      entityType: input.entityType,
      entityId: input.entityId,
      diffJson: { approvalId: req.id, status: 'pending' },
    });

    return { approval: { id: req.id, status: req.status, entityType: req.entityType, entityId: req.entityId } };
  });
}

export async function decideApprovalRequest(
  db: TallymaticDb,
  input: DecideApprovalInput & { organizationId: string; approvalId: string; actorId?: string }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const [existing] = await tx
      .select()
      .from(approvalRequests)
      .where(
        and(
          eq(approvalRequests.id, input.approvalId),
          eq(approvalRequests.organizationId, input.organizationId)
        )
      )
      .for('update');

    if (!existing) {
      throw new NotFoundError('Approval request not found');
    }

    if (existing.requestedBy && input.actorId && existing.requestedBy === input.actorId) {
      throw new ForbiddenError('Requester cannot approve or reject their own approval request');
    }

    if (existing.status !== 'pending') {
      throw new StateConflictError(`Approval request is already ${existing.status}`, 'APPROVAL_ALREADY_DECIDED');
    }

    const [updated] = await tx
      .update(approvalRequests)
      .set({
        status: input.decision,
        decidedBy: input.actorId,
        decidedAt: new Date(),
        notes: input.notes ?? existing.notes,
      })
      .where(and(eq(approvalRequests.id, existing.id), eq(approvalRequests.status, 'pending')))
      .returning();

    if (!updated) {
      throw new StateConflictError('Concurrent approval decision');
    }

    await tx.insert(auditLogs).values({
      organizationId: input.organizationId,
      actorId: input.actorId,
      eventType: input.decision === 'approved' ? 'approve' : 'reject',
      entityType: existing.entityType,
      entityId: existing.entityId,
      diffJson: { approvalId: existing.id, decision: input.decision, notes: input.notes ?? null },
    });

    return { approval: { id: updated.id, status: updated.status } };
  });
}

export async function createTask(
  db: TallymaticDb,
  input: CreateTaskInput & { organizationId: string; actorId?: string }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const assigneeId = input.assigneeId ?? input.actorId ?? null;

    if (assigneeId) {
      const [member] = await tx
        .select({ id: orgMemberPolicies.id })
        .from(orgMemberPolicies)
        .where(
          and(
            eq(orgMemberPolicies.organizationId, input.organizationId),
            eq(orgMemberPolicies.userId, assigneeId)
          )
        )
        .limit(1);

      if (!member) {
        throw new DomainError('Task assignee is not a member of this organization', 400, 'INVALID_TASK_ASSIGNEE');
      }
    }

    const [task] = await tx
      .insert(tasks)
      .values({
        organizationId: input.organizationId,
        title: input.title,
        description: input.description ?? null,
        assigneeId,
        entityType: input.entityType ?? null,
        entityId: input.entityId ?? null,
        dueDate: input.dueDate ?? null,
        status: 'open',
      })
      .returning();

    if (!task) {
      throw new DomainError('Failed to create task', 500, 'TASK_CREATE_FAILED');
    }

    await tx.insert(auditLogs).values({
      organizationId: input.organizationId,
      actorId: input.actorId,
      eventType: 'create',
      entityType: 'task',
      entityId: task.id,
      diffJson: { title: task.title, dueDate: task.dueDate },
    });

    return { task: { id: task.id, title: task.title, status: task.status, dueDate: task.dueDate } };
  });
}

export async function updateTaskStatus(
  db: TallymaticDb,
  input: UpdateTaskStatusInput & { organizationId: string; taskId: string; actorId?: string }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const [updated] = await tx
      .update(tasks)
      .set({ status: input.status })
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
      diffJson: { status: updated.status },
    });

    return { task: { id: updated.id, title: updated.title, status: updated.status } };
  });
}
