import { execFile } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { evaluate, exitCode, schedule } from './monitor-alerts.mjs';

const exec = promisify(execFile);
const outcomes = ['success', 'failed', 'replayed', 'retry_mismatch', 'rejected', 'price_changed'];
const workers = ['worker.ready', 'worker.job_failed', 'worker.bootstrap_warning', 'worker.queue_error'];
const results = ['reconciliation.failed', 'reconciliation.completed', 'reconciliation.unresolved'];

async function railway(args) {
  const { stdout } = await exec('railway', args, { timeout: 35_000, maxBuffer: 2_097_152 });

  return JSON.parse(stdout);
}

function count(row) {
  const value = row.values?.[0];

  if (row.values?.length !== 1 || !Number.isSafeInteger(value) || value < 0) {
    throw new Error('Invalid count');
  }

  return value;
}

function grouped(rows, field, allowed) {
  const counts = {};

  for (const row of rows) {
    const label = row.labels?.[field];

    if (typeof label !== 'string' || !allowed(label)) {
      throw new Error('Invalid group');
    }

    counts[label] = (counts[label] ?? 0) + count(row);
  }

  return counts;
}

function latestResult(rows, expected) {
  const runs = rows.map(row => {
    const event = row.labels?.['@event'];
    const timestamp = row.labels?.['@ts'];

    if (count(row) !== 1 || !results.includes(event) || new Date(timestamp).toISOString() !== timestamp) {
      throw new Error('Ambiguous reconciliation');
    }

    return { event, timestamp };
  }).sort((a, b) => b.timestamp.localeCompare(a.timestamp));

  if (runs.length !== expected || runs[0].timestamp === runs[1].timestamp) {
    throw new Error('Incomplete reconciliation history');
  }

  return runs[0];
}

async function observe(load) {
  try {
    return await load();
  } catch {
    return null;
  }
}

export async function monitor(args, run = railway, now = Date.now()) {
  const [environment, service, baseline] = args;

  if (args.length !== 3 || !['production', 'staging'].includes(environment) ||
      !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,62}$/.test(service) || !/^(0|[1-9]\d{0,8})$/.test(baseline)) {
    return { status: 'unknown', incidents: [], unavailable: ['arguments'] };
  }

  function query(expression, minutes, parse) {
    return observe(async () => {
      const result = await run(['o11y', 'query', expression, '--since', minutes + 'm', '--step', '0', '-e', environment, '--json']);
      const rows = result.series?.series;

      if (result.environment?.name !== environment || result.warnings?.length || !Array.isArray(rows)) {
        throw new Error('Unavailable aggregate');
      }

      return parse(rows);
    });
  }

  const logs = 'logs{service=' + service + ' @event=';
  const reconciliation = logs + '~"reconciliation.*"} rollup count by @event';
  const dailyCounts = rows => grouped(rows, '@event', label => results.includes(label));
  const deploymentQuery = observe(async () => {
    const [latest] = await run(['deployment', 'list', '--service', service, '--environment', environment, '--limit', '1', '--json']);
    const createdAt = Date.parse(latest.createdAt);

    if (!Number.isFinite(createdAt) || createdAt > now || typeof latest.status !== 'string') {
      throw new Error('Unavailable deployment');
    }

    return { createdAt, status: latest.status };
  });
  const since = time => Math.max(1, Math.ceil((now - time) / 60_000));
  const [deployment, http, postings] = await Promise.all([
    deploymentQuery,
    query('http{service=' + service + '} rollup count by http_status', 15,
      rows => grouped(rows, 'http_status', label => /^[1-5]\d\d$/.test(label))),
    query(logs + 'api.posting} rollup count by @outcome', 15, rows => grouped(rows, '@outcome', label => outcomes.includes(label))),
  ]);
  const [workerEvents, ready, totals] = await Promise.all([
    query(logs + '~"worker.*"} rollup count by @event', 15, rows => grouped(rows, '@event', label => workers.includes(label))),
    deployment && query(logs + 'worker.ready} rollup count', Math.min(2880, since(deployment.createdAt)), rows => count(rows[0])),
    query(reconciliation, since(schedule(now).due), dailyCounts),
  ]);
  let credits = null;
  let older = null;
  const runs = Object.values(totals ?? {}).reduce((a, b) => a + b, 0);
  const latest = runs > 1 && await query(reconciliation + ', @ts', since(schedule(now).due), rows => latestResult(rows, runs));
  const daily = latest ? { [latest.event]: 1 } : totals;
  const ambiguous = runs > 1 && !latest;

  if (!ambiguous && daily?.['reconciliation.unresolved']) {
    const filter = latest ? ' @ts="' + latest.timestamp + '"' : '';

    credits = await query(logs + 'reconciliation.unresolved' + filter + '} rollup max(@unresolvedCredits)', since(schedule(now).due),
      rows => count(rows[0]));
  } else if (daily && !Object.values(daily).some(Boolean)) {
    older = await query(reconciliation, 2880, dailyCounts);
  }

  const report = evaluate({ deployment, http, postings, workers: workerEvents, ready, daily, credits, older, ambiguous }, now, Number(baseline));

  return { environment, service, ...report };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const report = await monitor(process.argv.slice(2));

  process.stdout.write(JSON.stringify(report) + '\n');
  process.exitCode = exitCode(report);
}
