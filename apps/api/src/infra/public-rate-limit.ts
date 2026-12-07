import type { MiddlewareHandler } from 'hono';
import { loadApiConfig } from '../config/env.js';
import type { ApiEnv } from './tenant-context.js';

interface RateBucket {
  count: number;
  resetAtMs: number;
}

function extractIp(c: Parameters<MiddlewareHandler<ApiEnv>>[0]): string {
  const hops = loadApiConfig().trustProxyHops;

  if (hops > 0) {
    const xff = c.req.header('x-forwarded-for');

    if (xff) {
      const parts = xff.split(',').map((s) => s.trim()).filter(Boolean);
      const idx = Math.max(0, parts.length - hops);

      if (parts[idx]) {
        return parts[idx];
      }
    }

    const realIp = c.req.header('x-real-ip');

    if (realIp) {
      return realIp.trim();
    }
  }

  const envObj = c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined;

  return envObj?.incoming?.socket?.remoteAddress || 'direct-client';
}

export function createPublicRateLimiter(opts: {
  getLimitPerMinute?: number;
  postLimitPerMinute?: number;
  windowMs?: number;
} = {}): MiddlewareHandler<ApiEnv> {
  const getLimit = opts.getLimitPerMinute ?? 60;
  const postLimit = opts.postLimitPerMinute ?? 10;
  const windowMs = opts.windowMs ?? 60_000;
  const buckets = new Map<string, RateBucket>();

  return async (c, next) => {
    const now = Date.now();
    const isWrite = c.req.method === 'POST' || c.req.method === 'PUT' || c.req.method === 'PATCH';
    const limit = isWrite ? postLimit : getLimit;
    const key = `${isWrite ? 'W' : 'R'}:${extractIp(c)}`;
    const existing = buckets.get(key);

    if (!existing || existing.resetAtMs <= now) {
      if (buckets.size > 5_000) {
        for (const [k, b] of buckets.entries()) {
          if (b.resetAtMs <= now) {
            buckets.delete(k);
          }
        }
      }

      buckets.set(key, { count: 1, resetAtMs: now + windowMs });
      await next();

      return;
    }

    if (existing.count >= limit) {
      const retrySec = Math.max(1, Math.ceil((existing.resetAtMs - now) / 1000));

      c.header('Retry-After', String(retrySec));

      return c.json({ ok: false, error: 'Too many requests; please retry shortly', code: 'RATE_LIMITED' }, 429);
    }

    existing.count += 1;
    await next();
  };
}
