import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OpenAPIHono } from '@hono/zod-openapi';
import { afterAll, describe, expect, it } from 'vitest';
import { registerWebSpaFallback } from '../infra/serve-web-spa.js';
import type { ApiEnv } from '../infra/tenant-context.js';

describe('registerWebSpaFallback', () => {
  const tempRoot = mkdtempSync(join(tmpdir(), 'tezaccount-spa-test-'));
  const distDir = join(tempRoot, 'dist');
  const assetsDir = join(distDir, 'assets');

  mkdirSync(assetsDir, { recursive: true });
  writeFileSync(join(tempRoot, 'secret.txt'), 'TOP_SECRET_OUTSIDE_DIST');
  writeFileSync(join(distDir, 'index.html'), '<!doctype html><html><body>TezAccount App</body></html>');
  writeFileSync(join(assetsDir, 'app.js'), 'console.info("ok");');
  writeFileSync(join(distDir, 'favicon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"></svg>');

  afterAll(() => {
    rmSync(tempRoot, { recursive: true, force: true });
  });

  function buildApp(enabled: boolean) {
    const app = new OpenAPIHono<ApiEnv>();
    app.get('/api/health', (c) => c.json({ ok: true }));
    registerWebSpaFallback(app, enabled, distDir);

    return app;
  }

  it('serves index.html on root and SPA client routes with no-cache', async () => {
    const app = buildApp(true);
    const rootRes = await app.request('/');

    expect(rootRes.status).toBe(200);
    expect(rootRes.headers.get('content-type')).toContain('text/html');
    expect(rootRes.headers.get('cache-control')).toBe('no-cache');
    expect(await rootRes.text()).toContain('TezAccount App');

    const deepRes = await app.request('/public/khata/token-123');

    expect(deepRes.status).toBe(200);
    expect(await deepRes.text()).toContain('TezAccount App');
  });

  it('serves static assets with MIME types and leaves /api/* 404 alone', async () => {
    const app = buildApp(true);
    const jsRes = await app.request('/assets/app.js');

    expect(jsRes.status).toBe(200);
    expect(jsRes.headers.get('content-type')).toContain('application/javascript');
    expect(jsRes.headers.get('cache-control')).toContain('immutable');

    const svgRes = await app.request('/favicon.svg');

    expect(svgRes.status).toBe(200);
    expect(svgRes.headers.get('content-type')).toBe('image/svg+xml');

    const missingApi = await app.request('/api/missing-route');

    expect(missingApi.status).toBe(404);

    const docsRoute = await app.request('/docs');

    expect(docsRoute.status).toBe(404);
  });

  it('blocks path traversal outside web/dist and stays inactive when disabled', async () => {
    const app = buildApp(true);
    const traversal = await app.request('/%2e%2e%2fsecret.txt');

    expect(traversal.status).toBe(404);
    expect(await traversal.text()).not.toContain('TOP_SECRET_OUTSIDE_DIST');

    const disabledApp = buildApp(false);

    expect((await disabledApp.request('/')).status).toBe(404);
  });
});
