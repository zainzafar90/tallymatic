import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import { logError } from './logger.js';
import { createPublicRateLimiter } from './public-rate-limit.js';
import type { ApiEnv } from './tenant-context.js';

const clientErrorPayloadSchema = z.object({
  source: z.enum(['react_boundary', 'window_error', 'unhandled_rejection']),
  name: z.string().trim().min(1).max(120).default('Error'),
  message: z.string().trim().min(1).max(600),
  stack: z.string().max(4000).optional(),
  componentStack: z.string().max(2000).optional(),
  route: z.string().trim().max(240).optional(),
  apiRequestId: z.string().trim().max(64).optional(),
});

export function createClientErrorRoutes() {
  const app = new OpenAPIHono<ApiEnv>();

  app.use('/api/public/client-errors', createPublicRateLimiter({ postLimitPerMinute: 20, getLimitPerMinute: 20 }));

  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/public/client-errors',
      tags: ['System'],
      request: {
        body: {
          content: {
            'application/json': { schema: clientErrorPayloadSchema },
          },
        },
      },
      responses: {
        202: {
          description: 'Client exception accepted for structured logging',
          content: {
            'application/json': {
              schema: z.object({ ok: z.boolean(), requestId: z.string().optional() }),
            },
          },
        },
      },
    }),
    async (c) => {
      const body = c.req.valid('json');
      const requestId = c.get('requestId');
      const userAgent = c.req.header('user-agent')?.slice(0, 200);

      logError('web.exception', `Web ${body.source}: ${body.message}`, undefined, {
        requestId,
        source: body.source,
        errorName: body.name,
        errorMessage: body.message,
        stack: body.stack,
        componentStack: body.componentStack,
        route: body.route,
        apiRequestId: body.apiRequestId,
        userAgent,
      });

      return c.json({ ok: true, requestId }, 202);
    }
  );

  return app;
}
