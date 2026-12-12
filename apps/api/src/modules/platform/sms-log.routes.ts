import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import type { TezAccountDb } from '@tezaccount/db';
import { isoDateSchema } from '@tezaccount/shared';
import { assertActorPermission, requireRoles, type ApiEnv } from '../../infra/tenant-context.js';
import { querySmsLog } from './sms-log.query.js';

const query = z.object({
  recipient: z.string().trim().max(180).optional(),
  status: z.string().trim().min(1).max(24).optional(),
  fromDate: isoDateSchema.optional(),
  toDate: isoDateSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
}).refine(input => !input.fromDate || !input.toDate || input.fromDate <= input.toDate);

export function createSmsLogRoutes(db: TezAccountDb) {
  const router = new OpenAPIHono<ApiEnv>();
  const path = '/api/platform/sms-log';

  router.get(path, requireRoles('owner', 'manager'));
  router.openapi(
    createRoute({
      method: 'get', path, tags: ['Platform & SaaS'], request: { query },
      responses: { 200: { description: 'Filtered stored SMS outcomes' } },
    }),
    async c => {
      assertActorPermission(c.get('permissions'), c.get('isOrgAdmin'), 'whatsapp_reminders', 'view');
      c.header('Cache-Control', 'no-store');

      return c.json(await querySmsLog(db, c.get('organizationId'), c.req.valid('query')));
    }
  );

  return router;
}
