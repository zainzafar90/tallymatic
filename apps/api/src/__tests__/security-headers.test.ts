import { describe, expect, it } from 'vitest';
import { createDb } from '@tezaccount/db';
import { createApp } from '../app.js';

const db = createDb('postgresql://tezaccount_app:x@127.0.0.1:1/none');

describe('security headers', () => {
  const app = createApp({ db, adminDb: db, nodeEnv: 'test' });

  it('sets hardening headers and no-store on /api responses, including errors', async () => {
    const res = await app.request('/api/does-not-exist');

    expect(res.headers.get('strict-transport-security')).toContain('includeSubDomains');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('x-frame-options')).toBe('DENY');
    expect(res.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
    expect(res.headers.get('content-security-policy')).toBe("frame-ancestors 'none'");
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('does not force no-store outside /api', async () => {
    const res = await app.request('/not-api');

    expect(res.headers.get('x-frame-options')).toBe('DENY');
    expect(res.headers.get('cache-control')).not.toBe('no-store');
  });
});
