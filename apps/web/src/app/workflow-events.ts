import { clientEventSchema, clientRevisionPattern, maxQueueAgeMs, maxQueueDepth, maxWorkflowDurationMs, type ClientEvent } from '@tezaccount/shared';
import { WORKSTATION_MEDIA_QUERY } from './use-media-query';

type Attempt = { workflow: 'sales_invoice' } | { workflow: 'pos_checkout' | 'pos_sync'; retry: boolean };
type Completion<W extends Attempt['workflow']> = Extract<ClientEvent, { workflow: W; durationMs: number }>['outcome'];

const waiting: string[] = [];
let resetAt = 0;
let reserved = 0;
let pendingOutcomes = 0;
let lastQueue: { depth: number; oldest?: string; at: number } | undefined;

function refreshBudget() {
  const now = Date.now();

  if (now >= resetAt) {
    resetAt = now + 60_000;
    reserved = waiting.length + pendingOutcomes;
  }
}

async function send(body: string) {
  await fetch('/api/public/client-events', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    keepalive: true,
    body,
  });
}

function flush() {
  refreshBudget();

  for (const body of waiting.splice(0)) {
    void send(body).catch(() => undefined);
  }
}

function report(fields: object, slots: 0 | 1 | 2) {
  try {
    refreshBudget();

    if (reserved + slots > 120 || (!navigator.onLine && waiting.length + pendingOutcomes + slots > 20)) {
      return false;
    }

    const revision = import.meta.env.VITE_RELEASE_SHA;
    const event = clientEventSchema.safeParse({
      ...fields,
      layout: window.matchMedia(WORKSTATION_MEDIA_QUERY).matches ? 'desktop' : 'mobile',
      clientRevision: clientRevisionPattern.test(revision) ? revision : undefined,
    });

    if (!event.success) {
      return false;
    }

    const body = JSON.stringify(event.data);

    reserved += slots;

    if (navigator.onLine) {
      void send(body).catch(() => undefined);
    } else {
      waiting.push(body);
      window.addEventListener('online', flush, { once: true });
    }

    return true;
  } catch {
    return false;
  }
}

export function beginWorkflow<T extends Attempt>(attempt: T) {
  const started = performance.now();
  const sampled = report({ ...attempt, outcome: 'started' }, 2);
  let completed = false;

  if (sampled) {
    pendingOutcomes += 1;
  }

  return (outcome: Completion<T['workflow']>) => {
    if (!sampled || completed) {
      return;
    }

    completed = true;
    const durationMs = Math.min(maxWorkflowDurationMs, Math.round(performance.now() - started));

    report({ ...attempt, outcome, durationMs }, 0);
    pendingOutcomes -= 1;
  };
}

export function reportQueue(depth: number, oldest?: string) {
  const now = Date.now();

  if (depth === 0 || !navigator.onLine || (lastQueue?.depth === depth && lastQueue.oldest === oldest && now - lastQueue.at < 10_000)) {
    return;
  }

  lastQueue = { depth, oldest, at: now };
  const age = now - Date.parse(oldest ?? '');

  report({
    workflow: 'pos_queue',
    outcome: 'pending',
    depth: Math.min(depth, maxQueueDepth),
    oldestAgeMs: age >= 0 ? Math.min(age, maxQueueAgeMs) : undefined,
  }, 1);
}
