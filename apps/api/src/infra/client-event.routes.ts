import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import { bodyLimit } from 'hono/body-limit';
import { clientEventSchema } from '@tezaccount/shared';
import { logInfo } from './logger.js';
import { createPublicRateLimiter } from './public-rate-limit.js';
import type { ApiEnv } from './tenant-context.js';

const path = '/api/public/client-events';
const content = { 'application/json': { schema: z.object({ ok: z.boolean() }) } };

export function createClientEventRoutes() {
  const app = new OpenAPIHono<ApiEnv>();
  let resetAt = Date.now() + 60_000;
  let count = 0;

  app.use(path, createPublicRateLimiter({ postLimitPerMinute: 120 }));
  app.use(path, bodyLimit({ maxSize: 512, onError: (c) => c.json({ ok: false }, 413) }));
  app.openapi(
    createRoute({
      method: 'post',
      path,
      tags: ['System'],
      request: { body: { required: true, content: { 'application/json': { schema: clientEventSchema } } } },
      responses: {
        202: { description: 'Workflow event accepted', content },
        400: { description: 'Invalid workflow event', content },
        413: { description: 'Payload too large', content },
        429: { description: 'Rate limit exceeded', content },
      },
    }),
    (c) => {
      const event = c.req.valid('json');
      const now = Date.now();

      if (now >= resetAt) {
        resetAt = now + 60_000;
        count = 0;
      }

      if (count >= 600) {
        return c.json({ ok: false }, 429);
      }

      count += 1;
      logInfo('web.workflow', 'Client workflow event', { untrusted: true, ...event });

      return c.json({ ok: true }, 202);
    },
    (result, c) => {
      if (!result.success) {
        return c.json({ ok: false }, 400);
      }
    }
  );

  return app;
}
