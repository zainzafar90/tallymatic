import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, constants as zlibConstants, gzipSync } from 'node:zlib';
import type { OpenAPIHono } from '@hono/zod-openapi';
import type { ApiEnv } from './tenant-context.js';

const DEFAULT_WEB_DIST_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../../../web/dist');
const MAX_CACHED_ASSETS = 256;
const MIN_COMPRESS_BYTES = 1024;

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

const COMPRESSIBLE_EXTS = new Set(['.html', '.js', '.mjs', '.css', '.svg', '.json', '.webmanifest', '.txt']);

interface CachedAsset {
  raw: Uint8Array;
  gzip?: Uint8Array;
  br?: Uint8Array;
  contentType: string;
  cacheControl: string;
}

function cacheControlFor(relPath: string, ext: string): string {
  if (ext === '.html') {
    return 'no-cache';
  }

  if (relPath.startsWith('assets/') || relPath.startsWith(`assets${sep}`)) {
    return 'public, max-age=31536000, immutable';
  }

  return 'public, max-age=3600';
}

function buildAssetEntry(filePath: string, relPath: string): CachedAsset {
  const ext = extname(filePath).toLowerCase();
  const rawBuf = readFileSync(filePath);
  const entry: CachedAsset = {
    raw: new Uint8Array(rawBuf),
    contentType: MIME_TYPES[ext] ?? 'application/octet-stream',
    cacheControl: cacheControlFor(relPath, ext),
  };

  if (COMPRESSIBLE_EXTS.has(ext) && rawBuf.byteLength >= MIN_COMPRESS_BYTES) {
    entry.br = new Uint8Array(
      brotliCompressSync(rawBuf, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 5 } })
    );
    entry.gzip = new Uint8Array(gzipSync(rawBuf, { level: 6 }));
  }

  return entry;
}

function pickEncoded(asset: CachedAsset, acceptEncoding: string): { body: Uint8Array; encoding?: 'br' | 'gzip' } {
  if (asset.br && acceptEncoding.includes('br')) {
    return { body: asset.br, encoding: 'br' };
  }

  if (asset.gzip && acceptEncoding.includes('gzip')) {
    return { body: asset.gzip, encoding: 'gzip' };
  }

  return { body: asset.raw };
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

  const assetCache = new Map<string, CachedAsset>();
  const indexAsset = buildAssetEntry(indexHtmlPath, 'index.html');

  function loadAsset(filePath: string, relPath: string): CachedAsset {
    const hit = assetCache.get(filePath);

    if (hit) {
      return hit;
    }

    const entry = buildAssetEntry(filePath, relPath);

    if (assetCache.size < MAX_CACHED_ASSETS) {
      assetCache.set(filePath, entry);
    }

    return entry;
  }

  function respondWithAsset(acceptEncoding: string, asset: CachedAsset): Response {
    const { body, encoding } = pickEncoded(asset, acceptEncoding);
    const headers: Record<string, string> = {
      'Content-Type': asset.contentType,
      'Cache-Control': asset.cacheControl,
    };

    if (asset.br || asset.gzip) {
      headers.Vary = 'Accept-Encoding';
    }

    if (encoding) {
      headers['Content-Encoding'] = encoding;
    }

    return new Response(new Uint8Array(body), { status: 200, headers });
  }

  app.get('*', (c) => {
    const reqPath = c.req.path;

    if (reqPath === '/api' || reqPath.startsWith('/api/') || reqPath === '/docs' || reqPath.startsWith('/docs/')) {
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

    const acceptEncoding = c.req.header('accept-encoding') ?? '';

    if (candidate !== webDistDir && existsSync(candidate) && statSync(candidate).isFile()) {
      return respondWithAsset(acceptEncoding, loadAsset(candidate, relPath));
    }

    return respondWithAsset(acceptEncoding, indexAsset);
  });
}
