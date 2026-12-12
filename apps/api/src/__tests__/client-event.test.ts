import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDb } from '@tezaccount/db';
import { createApp } from '../app.js';
import { createClientEventRoutes } from '../infra/client-event.routes.js';
import { setLogSinkForTest, type LogRecord } from '../infra/logger.js';

const path = '/api/public/client-events';
const sample = { layout: 'mobile', workflow: 'pos_sync', outcome: 'failure', durationMs: 380, retry: true };

function request(body: unknown) {
  return { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

describe('public client events', () => {
  afterEach(() => {
    setLogSinkForTest(null);
    vi.useRealTimers();
  });

  it('logs a validated workflow without acquiring a session or copying caller metadata', async () => {
    const records: LogRecord[] = [];
    const db = createDb('postgresql://tezaccount_app:x@127.0.0.1:1/none');
    const app = createApp({ db, adminDb: db, nodeEnv: 'test' });
    const event = { ...sample, clientRevision: 'a'.repeat(40) };
    const input = request(event);

    setLogSinkForTest((record) => records.push(record));
    const res = await app.request(path, {
      ...input,
      headers: { ...input.headers, 'User-Agent': 'private-user', 'X-Request-Id': 'private-request' },
    });

    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ ok: true });
    const workflows = records.filter((record) => record.event === 'web.workflow');

    expect(workflows).toHaveLength(1);
    expect(workflows[0]).toMatchObject({ ...event, level: 'info', untrusted: true });
    expect(JSON.stringify(workflows)).not.toContain('private-');
  });

  it('rejects free text, mismatched states, out-of-range values and oversized bodies before logging', async () => {
    const app = createClientEventRoutes();
    const records: LogRecord[] = [];

    setLogSinkForTest((record) => records.push(record));

    for (const invalid of [
      { ...sample, customerId: 'unwanted' },
      { ...sample, workflow: 'unknown' },
      { ...sample, outcome: 'queued' },
      { ...sample, clientRevision: 'private' },
      { ...sample, durationMs: -1 },
      { ...sample, durationMs: 3_600_001 },
      { ...sample, durationMs: 1.5 },
      { layout: 'mobile', workflow: 'pos_queue', outcome: 'pending', depth: 10_001 },
      { layout: 'mobile', workflow: 'pos_queue', outcome: 'pending', depth: 1, oldestAgeMs: -1 },
    ]) {
      const res = await app.request(path, request(invalid));

      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ ok: false });
    }

    const oversized = await app.request(path, request({ ...sample, notes: 'a'.repeat(512) }));

    expect(oversized.status).toBe(413);
    expect(records).toEqual([]);
  });

  it('limits incoming traffic per address and globally, then allows a new window', async () => {
    vi.useFakeTimers();
    const app = createClientEventRoutes();
    const submit = (remoteAddress: string) => app.request(path, request(sample), { incoming: { socket: { remoteAddress } } });

    setLogSinkForTest(() => undefined);
    expect((await app.request(path, request({}))).status).toBe(400);
    expect((await app.request(path, request({ notes: 'a'.repeat(512) }))).status).toBe(413);

    for (let i = 0; i < 121; i += 1) {
      const res = await submit('127.0.0.1');

      expect(res.status).toBe(i < 120 ? 202 : 429);
    }

    for (let i = 120; i < 600; i += 1) {
      const res = await submit(`127.0.0.${2 + (i % 5)}`);

      expect(res.status).toBe(202);
    }

    expect((await submit('127.0.0.7')).status).toBe(429);
    vi.advanceTimersByTime(60_000);
    expect((await submit('127.0.0.1')).status).toBe(202);
  });
});
