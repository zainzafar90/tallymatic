import { afterEach, describe, expect, it } from 'vitest';
import { Hono } from 'hono';
import { createDb } from '@tallymatic/db';
import { createApp } from '../app.js';
import { handleApiError } from '../infra/errors.js';
import { setLogSinkForTest, type LogRecord } from '../infra/logger.js';
import { requestObservabilityMiddleware } from '../infra/request-observability.middleware.js';
import type { ApiEnv } from '../infra/tenant-context.js';

const db = createDb('postgresql://tallymatic_app:x@127.0.0.1:1/none');

describe('observability and exception tracking', () => {
  afterEach(() => {
    setLogSinkForTest(null);
  });

  it('attaches X-Request-Id, preserves valid caller IDs, and logs structured API requests', async () => {
    const records: LogRecord[] = [];
    const app = createApp({ db, adminDb: db, nodeEnv: 'test' });

    setLogSinkForTest((rec) => records.push(rec));

    const resAuto = await app.request('/api/does-not-exist');
    const autoId = resAuto.headers.get('x-request-id');

    expect(autoId).toBeTruthy();
    expect(records.some((r) => r.event === 'api.request_warn' && r.requestId === autoId && r.status === 401)).toBe(true);

    const resEcho = await app.request('/api/does-not-exist', {
      headers: { 'X-Request-Id': 'req-custom-12345' },
    });

    expect(resEcho.headers.get('x-request-id')).toBe('req-custom-12345');

    const resBad = await app.request('/api/does-not-exist', {
      headers: { 'X-Request-Id': 'bad id with spaces!!!' },
    });

    expect(resBad.headers.get('x-request-id')).not.toBe('bad id with spaces!!!');
  });

  it('logs structured 500, Postgres P0001 trigger, and FK constraint details without leaking internals to clients', async () => {
    const records: LogRecord[] = [];
    const testApp = new Hono<ApiEnv>();

    testApp.onError(handleApiError);
    testApp.use('*', requestObservabilityMiddleware());
    testApp.get('/api/boom', () => {
      throw new Error('Unexpected null pointer in ledger');
    });
    testApp.get('/api/pg-trigger', () => {
      const cause = Object.assign(new Error('Foreign bank account only accepts USD postings'), {
        code: 'P0001',
        table: 'journal_lines',
        where: 'PL/pgSQL function enforce_journal_line_currency()',
      });

      throw Object.assign(new Error('Failed query'), { cause });
    });
    testApp.get('/api/pg-fk', () => {
      const cause = Object.assign(new Error('violates foreign key constraint'), {
        code: '23503',
        constraint: 'fk_fa_org_branch',
        table: 'fixed_assets',
      });

      throw Object.assign(new Error('Failed query'), { cause });
    });

    setLogSinkForTest((rec) => records.push(rec));

    const r500 = await testApp.request('/api/boom', { headers: { 'X-Request-Id': 'req-boom-0001' } });
    const body500 = (await r500.json()) as { ok: boolean; code: string; error: string; requestId?: string };

    expect(r500.status).toBe(500);
    expect(body500).toEqual({
      ok: false,
      code: 'INTERNAL_ERROR',
      error: 'Internal server error',
      requestId: 'req-boom-0001',
    });
    expect(records.find((r) => r.event === 'api.exception')).toMatchObject({
      level: 'error',
      requestId: 'req-boom-0001',
      errorMessage: 'Unexpected null pointer in ledger',
      status: 500,
    });

    const rTrig = await testApp.request('/api/pg-trigger', { headers: { 'X-Request-Id': 'req-trig-0002' } });
    const bodyTrig = (await rTrig.json()) as { code: string; requestId?: string };

    expect(rTrig.status).toBe(409);
    expect(bodyTrig.code).toBe('INVARIANT_CONFLICT');
    expect(bodyTrig.requestId).toBe('req-trig-0002');
    expect(records.find((r) => r.event === 'db.invariant_violation')).toMatchObject({
      level: 'error',
      requestId: 'req-trig-0002',
      pgCode: 'P0001',
      pgTable: 'journal_lines',
    });

    const rFk = await testApp.request('/api/pg-fk', { headers: { 'X-Request-Id': 'req-fk-00003' } });

    expect(rFk.status).toBe(400);
    expect(records.find((r) => r.event === 'db.constraint_error')).toMatchObject({
      level: 'warn',
      requestId: 'req-fk-00003',
      pgCode: '23503',
      pgConstraint: 'fk_fa_org_branch',
    });
  });

  it('ingests frontend client exceptions into structured error logs via /api/public/client-errors', async () => {
    const records: LogRecord[] = [];
    const app = createApp({ db, adminDb: db, nodeEnv: 'test' });

    setLogSinkForTest((rec) => records.push(rec));

    const res = await app.request('/api/public/client-errors', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Request-Id': 'req-web-00004' },
      body: JSON.stringify({
        source: 'react_boundary',
        name: 'TypeError',
        message: 'Cannot read properties of undefined',
        route: '/purchases',
        apiRequestId: 'api-ref-9999',
      }),
    });
    const body = (await res.json()) as { ok: boolean; requestId?: string };

    expect(res.status).toBe(202);
    expect(body).toEqual({ ok: true, requestId: 'req-web-00004' });
    expect(records.find((r) => r.event === 'web.exception')).toMatchObject({
      level: 'error',
      source: 'react_boundary',
      errorName: 'TypeError',
      route: '/purchases',
      apiRequestId: 'api-ref-9999',
    });
  });
});
