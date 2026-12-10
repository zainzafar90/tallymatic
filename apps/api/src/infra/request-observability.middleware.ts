import type { MiddlewareHandler } from 'hono';
import { logError, logInfo, logWarn, normalizeRequestId, redactLogPath } from './logger.js';
import type { ApiEnv } from './tenant-context.js';

const SLOW_REQUEST_MS = 1500;

export function requestObservabilityMiddleware(): MiddlewareHandler<ApiEnv> {
  return async (c, next) => {
    const startedAt = performance.now();
    const requestId = normalizeRequestId(c.req.header('x-request-id'));

    c.set('requestId', requestId);
    c.header('X-Request-Id', requestId);

    await next();

    c.header('X-Request-Id', requestId);

    const rawPath = c.req.path;

    if (!rawPath.startsWith('/api/')) {
      return;
    }

    const durationMs = Math.round((performance.now() - startedAt) * 10) / 10;
    const status = c.res.status;

    if (rawPath === '/api/health' && status < 400 && durationMs < 500) {
      return;
    }

    const safePath = redactLogPath(rawPath);
    const fields = {
      requestId,
      method: c.req.method,
      path: safePath,
      status,
      durationMs,
      organizationId: c.get('organizationId'),
      actorId: c.get('actorId'),
      actorRole: c.get('actorRole'),
    };
    const summary = `${c.req.method} ${safePath} ${status} (${durationMs}ms)`;

    if (status >= 500) {
      logError('api.request_error', summary, undefined, fields);

      return;
    }

    if (status >= 400) {
      logWarn('api.request_warn', summary, fields);

      return;
    }

    if (durationMs >= SLOW_REQUEST_MS) {
      logWarn('api.slow_request', summary, fields);

      return;
    }

    logInfo('api.request', summary, fields);
  };
}
