import { createHash } from 'node:crypto';
import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import { logWarn } from './logger.js';
import { createPublicRateLimiter } from './public-rate-limit.js';
import type { ApiEnv } from './tenant-context.js';

const MAX_GLOBAL_PER_MINUTE = 120;
const GLOBAL_WINDOW_MS = 60_000;
const knownErrors = new Set(['TypeError', 'ReferenceError', 'SyntaxError', 'RangeError', 'ApiHttpError', 'Error']);
const sections = new Set(['sales', 'purchases', 'pos', 'banking', 'reports', 'ledger', 'settings', 'inventory', 'fx', 'dashboard']);

function routeGroup(path: string) {
  const section = path.split(/[/?#]/)[1];

  if (section === 'khata') {
    return '/khata/:token';
  }

  return section && sections.has(section) ? `/${section}` : '/other';
}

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
  let globalWindowStart = Date.now();
  let globalCount = 0;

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
      const now = Date.now();

      if (now - globalWindowStart >= GLOBAL_WINDOW_MS) {
        globalWindowStart = now;
        globalCount = 0;
      }

      const requestId = c.get('requestId');

      if (globalCount >= MAX_GLOBAL_PER_MINUTE) {
        return c.json({ ok: true, requestId }, 202);
      }

      globalCount += 1;

      const body = c.req.valid('json');
      const errorName = knownErrors.has(body.name) ? body.name : 'Other';
      const fingerprint = createHash('sha256')
        .update(JSON.stringify([body.source, errorName, body.message, body.stack, body.componentStack]))
        .digest('hex').slice(0, 24);

      logWarn('web.exception', 'Client exception', {
        requestId,
        untrusted: true,
        source: body.source,
        errorName,
        fingerprint,
        route: body.route ? routeGroup(body.route) : undefined,
        apiRequestId: body.apiRequestId && /^[a-zA-Z0-9._-]{8,64}$/.test(body.apiRequestId) ? body.apiRequestId : undefined,
      });

      return c.json({ ok: true, requestId }, 202);
    }
  );

  return app;
}
