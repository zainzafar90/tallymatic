import { afterEach, describe, expect, it } from 'vitest';
import { Hono } from 'hono';
import { DomainError, handleApiError } from '../infra/errors.js';
import { setLogSinkForTest, type LogRecord } from '../infra/logger.js';
import { observePosting, recordReplay } from '../infra/posting-observability.js';
import type { ApiEnv } from '../infra/tenant-context.js';

describe('Posting telemetry', () => {
  afterEach(() => {
    setLogSinkForTest(null);
  });

  it('separates simultaneous attempts, committed retries, price changes and failures', async () => {
    const logs: LogRecord[] = [];
    const app = new Hono<ApiEnv>();

    setLogSinkForTest(record => logs.push(record));
    app.onError(handleApiError);
    app.use('*', observePosting);
    app.post('/api/pos/checkout', async c => {
      const kind = c.req.query('case');

      if (kind === 'retry' || kind === 'failed') {
        recordReplay();
      }

      await Promise.resolve();

      if (kind === 'failed') {
        throw new Error('rollback');
      }

      if (kind === 'price') {
        throw new DomainError('Review the price', 412, 'POS_QUOTE_CHANGED');
      }

      if (kind === 'key') {
        throw new DomainError('Rejected', 409, 'IDEMPOTENCY_PAYLOAD_MISMATCH');
      }

      return c.json({ private: 'Customer content' }, 201);
    });

    const cases = ['new', 'retry', 'failed', 'price', 'key'];
    const results = await Promise.all(cases.map(kind => app.request('/api/pos/checkout?case=' + kind, { method: 'POST' })));

    expect(results.map(r => r.status)).toEqual([201, 201, 500, 412, 409]);

    const events = logs.filter(r => r.event === 'api.posting');

    expect(events.map(e => e.outcome).sort()).toEqual(['failed', 'price_changed', 'replayed', 'retry_mismatch', 'success']);
    expect(JSON.stringify(events)).not.toMatch(/Customer content|Review the price|rollback|case=/);
  });
});
