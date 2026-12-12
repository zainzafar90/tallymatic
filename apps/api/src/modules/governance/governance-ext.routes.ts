import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import type { TezAccountDb } from '@tezaccount/db';
import { auditUserIdSchema, createMemberSchema, isoDateSchema, updateRoleSchema } from '@tezaccount/shared';
import { requireAnyPermission, requireOrgAdmin, requireRoles, type ApiEnv } from '../../infra/tenant-context.js';
import { addOrgMember, deleteCustomRole, updateRoleDetails } from './governance-members.service.js';
import { deleteTask, getTasksWorkspace, queryAuditLogs, queryAuditOptions } from './governance-tasks.service.js';

const idParam = z.object({ id: z.string().uuid() });
const auditQuery = z.object({
  entityType: z.string().max(64).optional(),
  eventType: z.string().max(64).optional(),
  auditUserId: auditUserIdSchema.optional(),
  fromDate: isoDateSchema.optional(),
  toDate: isoDateSchema.optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
  offset: z.coerce.number().int().min(0).max(1_000_000).optional(),
}).refine(q => !q.fromDate || !q.toDate || q.fromDate <= q.toDate);

export function createGovernanceExtRoutes(db: TezAccountDb, adminDb: TezAccountDb) {
  const router = new OpenAPIHono<ApiEnv>();

  router.post('/api/governance/members', requireOrgAdmin());
  router.patch('/api/governance/roles/*', requireOrgAdmin());
  router.delete('/api/governance/roles/*', requireOrgAdmin());
  router.get('/api/governance/tasks', requireAnyPermission(['task_center'], 'view', ['owner', 'manager', 'clerk']));
  router.delete('/api/governance/tasks/*', requireRoles('owner', 'manager'));

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/governance/members',
      tags: ['Users & Roles'],
      request: { body: { content: { 'application/json': { schema: createMemberSchema } } } },
      responses: { 201: { description: 'Added team member to organization' } },
    }),
    async (c) => {
      const res = await addOrgMember(db, adminDb, {
        ...c.req.valid('json'),
        organizationId: c.get('organizationId'),
        actorId: c.get('actorId'),
        actorIsOrgAdmin: c.get('isOrgAdmin'),
      });

      return c.json({ ok: true, ...res }, 201);
    }
  );

  router.openapi(
    createRoute({
      method: 'patch',
      path: '/api/governance/roles/{id}',
      tags: ['Users & Roles'],
      request: { params: idParam, body: { content: { 'application/json': { schema: updateRoleSchema } } } },
      responses: { 200: { description: 'Updated custom role details' } },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      const res = await updateRoleDetails(db, {
        ...c.req.valid('json'),
        roleId: id,
        organizationId: c.get('organizationId'),
        actorId: c.get('actorId'),
        actorIsOrgAdmin: c.get('isOrgAdmin'),
      });

      return c.json({ ok: true, ...res });
    }
  );

  router.openapi(
    createRoute({
      method: 'delete',
      path: '/api/governance/roles/{id}',
      tags: ['Users & Roles'],
      request: { params: idParam },
      responses: { 200: { description: 'Deleted unused custom role' } },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      const res = await deleteCustomRole(db, {
        roleId: id,
        organizationId: c.get('organizationId'),
        actorId: c.get('actorId'),
        actorIsOrgAdmin: c.get('isOrgAdmin'),
      });

      return c.json({ ok: true, ...res });
    }
  );

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/governance/tasks',
      tags: ['Task Center'],
      responses: { 200: { description: 'Tasks and pending approvals for Task Center' } },
    }),
    async (c) =>
      c.json(
        await getTasksWorkspace(db, c.get('organizationId'), {
          actorRole: c.get('actorRole'),
          isOrgAdmin: c.get('isOrgAdmin'),
          permissions: c.get('permissions'),
        })
      )
  );

  router.openapi(
    createRoute({
      method: 'delete',
      path: '/api/governance/tasks/{id}',
      tags: ['Task Center'],
      request: { params: idParam },
      responses: { 200: { description: 'Deleted task' } },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      const res = await deleteTask(db, {
        taskId: id,
        organizationId: c.get('organizationId'),
        actorId: c.get('actorId'),
      });

      return c.json({ ok: true, ...res });
    }
  );

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/governance/audit-options',
      tags: ['Activity History'],
      responses: { 200: { description: 'Recorded activity types and actors' } },
    }),
    async c => c.json(await queryAuditOptions(db, c.get('organizationId'), {
      actorId: c.get('actorId'), actorRole: c.get('actorRole'),
      hideCostAndMargin: c.get('hideCostAndMargin'), permissions: c.get('permissions'),
    }))
  );

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/governance/audit-logs',
      tags: ['Activity History'],
      request: { query: auditQuery },
      responses: { 200: { description: 'Filtered activity history log' } },
    }),
    async (c) => {
      const q = c.req.valid('query');

      return c.json(
        await queryAuditLogs(db, {
          organizationId: c.get('organizationId'),
          ...q,
          auditType: q.eventType, auditEntityType: q.entityType,
          actor: {
            actorId: c.get('actorId'),
            actorRole: c.get('actorRole'),
            hideCostAndMargin: c.get('hideCostAndMargin'),
            permissions: c.get('permissions'),
          },
        })
      );
    }
  );

  return router;
}
