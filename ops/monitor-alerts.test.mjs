import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evaluate, exitCode, schedule } from './monitor-alerts.mjs';
import { monitor } from './monitor-railway.mjs';

const now = Date.parse('2026-12-13T00:00:00Z');
const hour = 3_600_000;
const args = ['production', 'tallymatic', '972'];
const deployment = { status: 'SUCCESS', createdAt: now - 10 * hour };
const baseline = {
  deployment, http: { 200: 100 }, postings: {}, workers: {}, ready: 1,
  daily: { 'reconciliation.unresolved': 1 }, credits: 972, older: null,
};
const evaluateAt = (change, at = now) => evaluate({ ...baseline, ...change }, at, 972);

test('03:15 Karachi deadline includes the full one-hour job allowance and deployment grace', () => {
  const deadline = Date.parse('2026-12-12T23:15Z');
  const empty = { daily: {}, credits: null, older: {} };

  assert.equal(schedule(deadline - 1).nextDeadline, deadline);
  assert.equal(evaluateAt(empty, deadline - 1).status, 'pending');
  assert.equal(evaluateAt(empty, deadline).reconciliation.result, 'missing');
  assert.equal(evaluateAt({ ...empty, older: baseline.daily }, deadline).reconciliation.result, 'stale');
  const startup = { ...empty, deployment: { ...deployment, createdAt: now - 60_000 }, ready: 0 };

  assert.equal(evaluateAt(startup).worker, 'starting');
  assert.equal(evaluateAt(startup).status, 'pending');
  assert.equal(exitCode(evaluateAt({ ...startup, older: baseline.daily })), 2);
  assert.equal(exitCode(evaluateAt({ ...startup, older: null })), 2);
  assert.equal(exitCode(evaluateAt({ ...startup, older: { 'reconciliation.failed': 1 } })), 1);
  assert.deepEqual(evaluateAt(startup, now + 5 * 60_000).incidents, ['worker_registration_missing']);
  assert.equal(evaluateAt({ ...startup, ready: 1 }, deadline + 24 * hour).status, 'incident');
});

test('accounting failures stay visible, recovery preserves the historical warning, count changes alert', () => {
  const failed = evaluateAt({ daily: { 'reconciliation.failed': 1 } });

  assert.equal(exitCode(failed), 1);
  assert.deepEqual(failed.incidents, ['reconciliation_failed']);
  assert.equal(evaluateAt({}).status, 'baseline');
  assert.equal(exitCode(evaluateAt({})), 0);
  assert.deepEqual(evaluateAt({ credits: 971 }).incidents, ['credit_count_changed']);
  assert.deepEqual(evaluateAt({ credits: 973 }).incidents, ['credit_count_changed']);
  assert.equal(exitCode(evaluateAt({ credits: null })), 2);
  assert.equal(evaluate({ ...baseline, daily: { 'reconciliation.completed': 1 } }, now, 0).status, 'clear');
});

test('server incidents recover without counting mismatches, rejections or browser reports as failures', () => {
  const postings = { replayed: 50, rejected: 42, retry_mismatch: 34, price_changed: 27 };
  const workers = { 'worker.bootstrap_warning': 1, 'worker.job_failed': 3, 'worker.queue_error': 1 };
  const incident = evaluateAt({ http: { 200: 147, 503: 2, 500: 1 }, workers, postings: { ...postings, failed: 2 } });

  assert.deepEqual(incident.incidents, ['http_5xx', 'posting_failed', ...Object.keys(workers)]);
  assert.equal(exitCode(incident), 1);
  const recovered = evaluateAt({ http: { 200: 148, 500: 3 }, postings, browser: { failure: 100 } });

  assert.equal(exitCode(recovered), 0);
  assert.equal(recovered.postings.retry_mismatch, 34);
  assert.equal(evaluateAt({}).postings.activity, 'no_activity');
  assert.equal(exitCode(evaluateAt({ http: {} })), 2);
  assert.equal(exitCode(evaluateAt({ postings: null })), 2);
  assert.equal(exitCode(evaluateAt({ http: null, workers })), 1);
});

const row = (labels, value) => ({ labels, values: [value] });

function fixture(run) {
  return async command => {
    if (command[0] === 'deployment') {
      assert.deepEqual(command, ['deployment', 'list', '--service', 'tallymatic', '--environment', 'production', '--limit', '1', '--json']);

      return [{ ...deployment, createdAt: new Date(deployment.createdAt).toISOString(), meta: 'private' }];
    }

    const expression = command[2];

    assert.deepEqual(command.slice(0, 2), ['o11y', 'query']);
    assert.deepEqual(command.slice(5), ['--step', '0', '-e', 'production', '--json']);
    assert.match(expression, /^(logs|http)\{service=tallymatic/);
    assert.doesNotMatch(expression, /web\./);
    const custom = run?.(expression);
    const rows = {
      'http{service=tallymatic} rollup count by http_status': [row({ http_status: '200' }, 18)],
      'logs{service=tallymatic @event=api.posting} rollup count by @outcome': [row({ '@outcome': 'replayed' }, 3)],
      'logs{service=tallymatic @event=~"worker.*"} rollup count by @event': [],
      'logs{service=tallymatic @event=worker.ready} rollup count': [row({}, 1)],
      'logs{service=tallymatic @event=~"reconciliation.*"} rollup count by @event': [row({ '@event': 'reconciliation.unresolved' }, 1)],
      'logs{service=tallymatic @event=reconciliation.unresolved} rollup max(@unresolvedCredits)': [row({}, 972)],
    };

    return { environment: { name: 'production' }, series: { series: custom ?? rows[expression] } };
  };
}

test('explicit read-only target, validated aggregate labels and no raw Railway metadata or error text', async () => {
  const good = await monitor(args, fixture(), now);

  assert.equal(good.status, 'baseline');
  assert.equal(good.http.total, 18);
  assert.equal(good.postings.replayed, 3);
  assert.doesNotMatch(JSON.stringify(good), /private/);
  const bad = await monitor(args, fixture(query => {
    if (query.includes('api.posting')) {
      return [row({ '@outcome': 'private' }, 6)];
    }

    if (query.includes('worker.ready')) {
      throw new Error('private');
    }

    if (query.startsWith('http')) {
      return [row({ http_status: '200' }, null)];
    }
  }), now);

  assert.deepEqual(bad.unavailable, ['http', 'postings', 'worker_registration']);
  assert.equal(exitCode(bad), 2);
  assert.doesNotMatch(JSON.stringify(bad), /private/);
  let calls = 0;
  const invalid = await monitor(['production', 'bad service', '972'], () => calls++, now);

  assert.equal(exitCode(invalid), 2);
  assert.equal(calls, 0);
});

test('a later verified run clears a failure, while ambiguous ordering never clears it', async () => {
  const mixed = [row({ '@event': 'reconciliation.failed' }, 1), row({ '@event': 'reconciliation.completed' }, 1)];
  const run = times => monitor(['production', 'tallymatic', '0'], fixture(query => {
    if (query.includes('reconciliation.*')) {
      return query.endsWith('@ts') ? times : mixed;
    }
  }), now);

  const failed = row({ '@event': 'reconciliation.failed', '@ts': '2026-12-12T22:17:00.000Z' }, 1);
  const recovery = row({ '@event': 'reconciliation.completed', '@ts': '2026-12-12T22:25:00.000Z' }, 1);

  assert.equal((await run([recovery, failed])).status, 'clear');
  const unknown = await run(mixed);

  assert.equal(unknown.status, 'incident');
  assert.deepEqual(unknown.unavailable, ['latest_reconciliation']);
});
