import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import type { TezAccountDb } from '@tezaccount/db';
import type { ApiEnv } from '../../infra/tenant-context.js';
import { getChequePreview, printRequestSchema, requestChequePrint } from './cheque-print.service.js';

const path = '/api/banking/pdcs/{id}/print';
const params = z.object({ id: z.string().uuid() });
const tags = ['Banking & PDC'];

export function createChequePrintRoutes(db: TezAccountDb) {
  const router = new OpenAPIHono<ApiEnv>();

  router.openapi(
    createRoute({
      method: 'get', path, tags,
      request: { params, query: z.object({ history: z.literal('1').optional() }) },
      responses: { 200: { description: 'Current payable cheque fields and optional print request history' } },
    }),
    async c => {
      const preview = await getChequePreview(db, c.var, c.req.valid('param').id, c.req.valid('query').history === '1');

      c.header('Cache-Control', 'private, no-store');

      return c.json(preview);
    }
  );

  router.openapi(
    createRoute({
      method: 'post', path, tags,
      request: { params, body: { required: true, content: { 'application/json': { schema: printRequestSchema } } } },
      responses: { 200: { description: 'Recorded cheque print request' } },
    }),
    async c => {
      const result = await requestChequePrint(db, c.var, c.req.valid('param').id, c.req.valid('json'));

      c.header('Cache-Control', 'private, no-store');

      return c.json(result);
    }
  );

  return router;
}
