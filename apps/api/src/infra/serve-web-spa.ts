import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { OpenAPIHono } from '@hono/zod-openapi';
import type { ApiEnv } from './tenant-context.js';

const DEFAULT_WEB_DIST_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../../../web/dist');

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

function cacheControlFor(relPath: string, ext: string): string {
  if (ext === '.html') {
    return 'no-cache';
  }

  if (relPath.startsWith('assets/') || relPath.startsWith(`assets${sep}`)) {
    return 'public, max-age=31536000, immutable';
  }

  return 'public, max-age=3600';
}

export function registerWebSpaFallback(
  app: OpenAPIHono<ApiEnv>,
  enabled: boolean,
  distDir: string = DEFAULT_WEB_DIST_DIR
): void {
  const webDistDir = resolve(distDir);
  const indexHtmlPath = join(webDistDir, 'index.html');

  if (!enabled || !existsSync(indexHtmlPath)) {
    return;
  }

  app.get('*', (c) => {
    const reqPath = c.req.path;

    if (
      reqPath === '/api' ||
      reqPath.startsWith('/api/') ||
      reqPath === '/docs' ||
      reqPath.startsWith('/docs/')
    ) {
      return c.notFound();
    }

    let decodedPath: string;

    try {
      decodedPath = decodeURIComponent(reqPath);
    } catch {
      return c.text('Bad Request', 400);
    }

    const relPath = decodedPath.replace(/^\/+/, '');
    const candidate = resolve(webDistDir, relPath);

    if (candidate !== webDistDir && !candidate.startsWith(`${webDistDir}${sep}`)) {
      return c.notFound();
    }

    if (candidate !== webDistDir && existsSync(candidate) && statSync(candidate).isFile()) {
      const ext = extname(candidate).toLowerCase();
      const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';

      return c.body(readFileSync(candidate), 200, {
        'Content-Type': contentType,
        'Cache-Control': cacheControlFor(relPath, ext),
      });
    }

    return c.body(readFileSync(indexHtmlPath), 200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-cache',
    });
  });
}
