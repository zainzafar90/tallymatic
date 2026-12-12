import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import type { TezAccountDb } from '@tezaccount/db';
import { setMemberLocksSchema } from '@tezaccount/shared';
import { requireOrgAdmin, type ApiEnv } from '../../infra/tenant-context.js';
import { memberLockHistory } from './member-locks.query.js';
import { setMemberLocks } from './member-locks.service.js';

const path = '/api/governance/members/lock-dates';
const query = z.object({
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
  policyId: z.string().uuid().optional(),
});

export function createMemberLocksRoutes(db: TezAccountDb) {
  const router = new OpenAPIHono<ApiEnv>();

  router.get(path, requireOrgAdmin());
  router.patch(path, requireOrgAdmin());
  router.openapi(createRoute({
    method: 'get', path, tags: ['Users & Roles'], request: { query },
    responses: { 200: { description: 'Member date lock history' } },
  }), async c => c.json(await memberLockHistory(db, c.var, c.req.valid('query'))));
  router.openapi(createRoute({
    method: 'patch', path, tags: ['Users & Roles'],
    request: { body: { required: true, content: { 'application/json': { schema: setMemberLocksSchema } } } },
    responses: { 200: { description: 'Apply one lock rule to the selected active members' } },
  }), async c => c.json(await setMemberLocks(db, c.var, c.req.valid('json'))));

  return router;
}
