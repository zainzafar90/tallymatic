import type { MiddlewareHandler } from 'hono';
import { ForbiddenError } from './errors.js';
import type { ApiEnv } from './tenant-context.js';

const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/* CSRF origin guard for browser state-changing API calls */
export function csrfOriginGuard(allowedOrigins: string[]): MiddlewareHandler<ApiEnv> {
  return async (c, next) => {
    const path = c.req.path;

    if (
      STATE_CHANGING_METHODS.has(c.req.method) &&
      !path.startsWith('/api/public/webhooks/') &&
      !path.startsWith('/api/auth/')
    ) {
      const origin = c.req.header('Origin');
      const secFetchSite = c.req.header('Sec-Fetch-Site');
      const hasCookie = Boolean(c.req.header('Cookie'));

      if (origin && !allowedOrigins.includes(origin)) {
        throw new ForbiddenError('Cross-origin state-changing request rejected by CSRF guard');
      }

      if (!origin && secFetchSite === 'cross-site') {
        throw new ForbiddenError('Cross-site state-changing request rejected by CSRF guard');
      }

      if (hasCookie && !origin) {
        const referer = c.req.header('Referer') ?? '';
        let refererOrigin = '';

        if (referer) {
          try {
            refererOrigin = new URL(referer).origin;
          } catch {
            /* Invalid Referer URL fails closed via empty refererOrigin */
          }
        }

        if (secFetchSite !== 'same-origin' || !allowedOrigins.includes(refererOrigin)) {
          throw new ForbiddenError('Cookie-authenticated mutation requires trusted Origin or same-origin Referer');
        }
      }
    }

    await next();
  };
}
