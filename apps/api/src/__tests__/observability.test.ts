import { afterEach, describe, expect, it } from 'vitest';
import { Hono } from 'hono';
import { createDb } from '@tezaccount/db';
import { createApp } from '../app.js';
import { handleApiError } from '../infra/errors.js';
import { redactLogPath, redactLogText, setLogSinkForTest, type LogRecord } from '../infra/logger.js';
import { requestObservabilityMiddleware } from '../infra/request-observability.middleware.js';
import type { ApiEnv } from '../infra/tenant-context.js';

const db = createDb('postgresql://tezaccount_app:x@127.0.0.1:1/none');

describe('observability and exception tracking', () => {
  afterEach(() => {
    setLogSinkForTest(null);
  });

  it('attaches X-Request-Id, preserves valid caller IDs, and redacts bearer tokens in paths', async () => {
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
    expect(redactLogPath('/api/public/khata/secret-token-999/statement.pdf')).toBe('/api/public/khata/:token/statement.pdf');
    expect(redactLogPath('/khata/secret-token-999')).toBe('/khata/:token');
    expect(redactLogText('Invalid callbackURL: https://app.example.com/reset?token=abc123&email=ali@shop.pk')).toBe(
      'Invalid callbackURL: https://app.example.com/reset?[redacted]'
    );
    expect(redactLogText('Auth failed for owner@fontec.pk with Bearer eyJsecret.jwt.token')).toBe(
      'Auth failed for [redacted-email] with Bearer [redacted]'
    );
  });

  it('logs 500, P0001 trigger, and DB conflicts without leaking SQL params or customer PII', async () => {
    const records: LogRecord[] = [];
    const testApp = new Hono<ApiEnv>();

    testApp.onError(handleApiError);
    testApp.use('*', requestObservabilityMiddleware());
    testApp.get('/api/boom', () => {
      throw new Error('Failed query: update customers set phone = $1\nparams: 03001234567,cnic-12345');
    });
    testApp.get('/api/pg-trigger', () => {
      const cause = Object.assign(new Error('Foreign bank account only accepts USD postings'), {
        code: 'P0001',
        table: 'journal_lines',
        where: 'PL/pgSQL function enforce_journal_line_currency()',
      });

      throw Object.assign(new Error('Failed query: insert into journal_lines\nparams: secret'), { cause });
    });
    testApp.get('/api/pg-dup', () => {
      const cause = Object.assign(new Error('duplicate key value violates unique constraint'), {
        code: '23505',
        constraint: 'uq_customers_org_phone',
        table: 'customers',
        detail: 'Key (organization_id, phone)=(org1, 03009876543) already exists.',
      });

      throw Object.assign(new Error('Failed query: update customers\nparams: 03009876543,42101-1234567-1'), { cause });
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
    const rec500 = records.find((r) => r.event === 'api.exception');
    expect(rec500).toMatchObject({ level: 'error', requestId: 'req-boom-0001', status: 500 });
    expect(JSON.stringify(rec500)).not.toContain('03001234567');
    expect(JSON.stringify(rec500)).not.toContain('cnic-12345');

    const rTrig = await testApp.request('/api/pg-trigger', { headers: { 'X-Request-Id': 'req-trig-0002' } });
    expect(rTrig.status).toBe(409);
    expect(records.find((r) => r.event === 'db.invariant_violation')).toMatchObject({
      level: 'error',
      requestId: 'req-trig-0002',
      pgCode: 'P0001',
      pgTable: 'journal_lines',
    });

    const rDup = await testApp.request('/api/pg-dup', { headers: { 'X-Request-Id': 'req-dup-00003' } });
    expect(rDup.status).toBe(409);
    const recDup = records.find((r) => r.event === 'db.conflict');
    expect(recDup).toMatchObject({
      level: 'warn',
      requestId: 'req-dup-00003',
      pgCode: '23505',
      pgConstraint: 'uq_customers_org_phone',
      pgTable: 'customers',
    });
    expect(JSON.stringify(recDup)).not.toContain('03009876543');
    expect(JSON.stringify(recDup)).not.toContain('42101-1234567-1');
  });

  it('ingests frontend client exceptions as untrusted warn logs and redacts khata tokens', async () => {
    const records: LogRecord[] = [];
    const app = createApp({ db, adminDb: db, nodeEnv: 'test' });

    setLogSinkForTest((rec) => records.push(rec));

    const res = await app.request('/api/public/client-errors', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Request-Id': 'req-web-00004' },
      body: JSON.stringify({
        source: 'react_boundary',
        name: 'TypeError',
        message: 'Cannot read properties of person@example.test',
        stack: 'Sensitive customer details',
        componentStack: 'Buyer data',
        route: '/khata/bearer-token-abc123',
        apiRequestId: 'api-ref-9999',
      }),
    });
    const body = (await res.json()) as { ok: boolean; requestId?: string };

    expect(res.status).toBe(202);
    expect(body).toEqual({ ok: true, requestId: 'req-web-00004' });
    const webRec = records.find((r) => r.event === 'web.exception');
    expect(webRec).toMatchObject({
      level: 'warn',
      untrusted: true,
      source: 'react_boundary',
      errorName: 'TypeError',
      route: '/khata/:token',
      apiRequestId: 'api-ref-9999',
    });
    expect(webRec?.fingerprint).toMatch(/^[a-f0-9]{24}$/);
    expect(JSON.stringify(webRec)).not.toMatch(/bearer-token-abc123|example.test|Sensitive customer|Buyer data/);
  });
});
