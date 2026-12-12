import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import type { TezAccountDb } from '@tezaccount/db';
import {
  createApprovalRequestSchema, createRoleSchema, createTaskSchema, decideApprovalSchema,
  setRolePermissionsSchema, updateMemberPolicySchema, updateTaskStatusSchema,
} from '@tezaccount/shared';
import { assertPermissionOrRole, requireAnyPermission, requireOrgAdmin, requireRoles, type ApiEnv } from '../../infra/tenant-context.js';
import { createApprovalRequest, createTask, decideApprovalRequest } from './governance-ops.service.js';
import { createRole, setRolePermissions, updateMemberPolicy } from './governance-rbac.service.js';
import { updateTask } from './governance-tasks.service.js';
import { getGovernanceOverview } from './governance.query.js';
import { createMemberLocksRoutes } from './member-locks.routes.js';

const idParam = z.object({ id: z.string().uuid() });
const userIdParam = z.object({ userId: z.string().uuid() });

export function createGovernanceRoutes(db: TezAccountDb) {
  const router = new OpenAPIHono<ApiEnv>();

  router.route('/', createMemberLocksRoutes(db));
  router.get('/api/governance/overview', requireAnyPermission(['roles_rbac', 'user_policies'], 'view', ['owner', 'manager']));
  router.post('/api/governance/roles', requireOrgAdmin());
  router.put('/api/governance/roles/*', requireOrgAdmin());
  router.patch('/api/governance/members/*', requireOrgAdmin());
  router.post('/api/governance/approvals', requireRoles('owner', 'manager', 'clerk'));
  router.post('/api/governance/approvals/:id/decide', requireRoles('owner', 'manager'));
  router.post('/api/governance/tasks', requireRoles('owner', 'manager', 'clerk'));
  router.patch('/api/governance/tasks/*', requireRoles('owner', 'manager', 'clerk'));

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/governance/overview',
      tags: ['Governance & RBAC'],
      responses: { 200: { description: '124-scope RBAC matrix, member policies, approvals, tasks, and audit log' } },
    }),
    async (c) =>
      c.json(
        await getGovernanceOverview(db, c.get('organizationId'), {
          actorId: c.get('actorId'),
          actorRole: c.get('actorRole'),
          isOrgAdmin: c.get('isOrgAdmin'),
          hideCostAndMargin: c.get('hideCostAndMargin'),
          permissions: c.get('permissions'),
        })
      )
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/governance/roles',
      tags: ['Governance & RBAC'],
      request: { body: { content: { 'application/json': { schema: createRoleSchema } } } },
      responses: { 201: { description: 'Created custom role' } },
    }),
    async (c) => {
      const res = await createRole(db, {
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
      method: 'put',
      path: '/api/governance/roles/{id}/permissions',
      tags: ['Governance & RBAC'],
      request: {
        params: idParam,
        body: { content: { 'application/json': { schema: setRolePermissionsSchema } } },
      },
      responses: { 200: { description: 'Updated granular role permissions' } },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      const res = await setRolePermissions(db, {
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
      method: 'patch',
      path: '/api/governance/members/{userId}/policy',
      tags: ['Governance & RBAC'],
      request: {
        params: userIdParam,
        body: { content: { 'application/json': { schema: updateMemberPolicySchema } } },
      },
      responses: { 200: { description: 'Updated per-user lock date and commercial guardrails' } },
    }),
    async (c) => {
      const { userId } = c.req.valid('param');
      const res = await updateMemberPolicy(db, {
        ...c.req.valid('json'),
        targetUserId: userId,
        organizationId: c.get('organizationId'),
        actorId: c.get('actorId'),
        actorIsOrgAdmin: c.get('isOrgAdmin'),
      });

      return c.json({ ok: true, ...res });
    }
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/governance/approvals',
      tags: ['Governance & RBAC'],
      request: { body: { content: { 'application/json': { schema: createApprovalRequestSchema } } } },
      responses: { 201: { description: 'Created approval request' } },
    }),
    async (c) => {
      const res = await createApprovalRequest(db, {
        ...c.req.valid('json'),
        organizationId: c.get('organizationId'),
        actorId: c.get('actorId'),
      });

      return c.json({ ok: true, ...res }, 201);
    }
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/governance/approvals/{id}/decide',
      tags: ['Governance & RBAC'],
      request: {
        params: idParam,
        body: { content: { 'application/json': { schema: decideApprovalSchema } } },
      },
      responses: { 200: { description: 'Approved or rejected pending request' } },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      const res = await decideApprovalRequest(db, {
        ...c.req.valid('json'),
        approvalId: id,
        organizationId: c.get('organizationId'),
        actorId: c.get('actorId'),
      });

      return c.json({ ok: true, ...res });
    }
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/governance/tasks',
      tags: ['Governance & RBAC'],
      request: { body: { content: { 'application/json': { schema: createTaskSchema } } } },
      responses: { 201: { description: 'Created Task Center item' } },
    }),
    async (c) => {
      const body = c.req.valid('json');

      if (body.assigneeId !== undefined && body.assigneeId !== c.get('actorId')) {
        assertPermissionOrRole(c.get('permissions'), c.get('isOrgAdmin'), c.get('actorRole'), 'task_assign', 'modify', 'owner', 'manager');
      }

      const res = await createTask(db, {
        ...body,
        organizationId: c.get('organizationId'),
        actorId: c.get('actorId'),
      });

      return c.json({ ok: true, ...res }, 201);
    }
  );

  router.openapi(
    createRoute({
      method: 'patch',
      path: '/api/governance/tasks/{id}',
      tags: ['Governance & RBAC'],
      request: {
        params: idParam,
        body: { content: { 'application/json': { schema: updateTaskStatusSchema } } },
      },
      responses: { 200: { description: 'Updated task status' } },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      const body = c.req.valid('json');

      if (body.assigneeId !== undefined && body.assigneeId !== c.get('actorId')) {
        assertPermissionOrRole(c.get('permissions'), c.get('isOrgAdmin'), c.get('actorRole'), 'task_assign', 'modify', 'owner', 'manager');
      }

      const res = await updateTask(db, {
        ...body,
        taskId: id,
        organizationId: c.get('organizationId'),
        actorId: c.get('actorId'),
      });

      return c.json({ ok: true, ...res });
    }
  );

  return router;
}
