import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('workflow events', () => {
  const network = { onLine: true };
  const post = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
  let browser: EventTarget;

  function payloads() {
    return post.mock.calls.map(([, init]) => JSON.parse(String(init.body)) as Record<string, unknown>);
  }

  beforeEach(() => {
    vi.resetModules();
    browser = new EventTarget();
    network.onLine = true;
    post.mockReset().mockResolvedValue(new Response(null, { status: 202 }));
    vi.stubGlobal('window', Object.assign(browser, { matchMedia: () => ({ matches: false }) }));
    vi.stubGlobal('navigator', network);
    vi.stubGlobal('fetch', post);
    vi.stubEnv('VITE_RELEASE_SHA', undefined);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it('sends one terminal outcome per attempt and excludes credentials, referrers and extra fields', async () => {
    const { beginWorkflow } = await import('./workflow-events');
    const clientRevision = 'f'.repeat(40);

    vi.stubEnv('VITE_RELEASE_SHA', clientRevision);
    const finish = beginWorkflow({ workflow: 'sales_invoice' });

    finish('success');
    finish('failure');
    beginWorkflow({ workflow: 'sales_invoice', customerId: 'unexpected' })('success');

    expect(payloads()).toEqual([
      { workflow: 'sales_invoice', layout: 'mobile', outcome: 'started', clientRevision },
      { workflow: 'sales_invoice', layout: 'mobile', outcome: 'success', durationMs: expect.any(Number), clientRevision },
    ]);
    expect(post).toHaveBeenCalledWith('/api/public/client-events', expect.objectContaining({
      method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer', keepalive: true,
    }));
  });

  it('delivers a bounded offline sample once and never retries failed telemetry', async () => {
    const { beginWorkflow } = await import('./workflow-events');

    network.onLine = false;

    for (let i = 0; i < 12; i += 1) {
      beginWorkflow({ workflow: 'pos_checkout', retry: false })('queued');
    }

    expect(post).not.toHaveBeenCalled();
    post.mockRejectedValue(new Error('reporting unavailable'));
    network.onLine = true;
    browser.dispatchEvent(new Event('online'));
    browser.dispatchEvent(new Event('online'));
    expect(post).toHaveBeenCalledTimes(20);
    expect(payloads()[1]).toMatchObject({ workflow: 'pos_checkout', outcome: 'queued', retry: false });

    post.mockImplementation(() => {
      throw new Error('fetch unavailable');
    });
    expect(() => beginWorkflow({ workflow: 'pos_sync', retry: true })('failure')).not.toThrow();
    vi.stubGlobal('window', {});
    expect(() => beginWorkflow({ workflow: 'sales_invoice' })('success')).not.toThrow();
  });

  it('deduplicates queue snapshots, omits unknown age and samples again as orders age', async () => {
    const { reportQueue } = await import('./workflow-events');

    vi.stubEnv('VITE_RELEASE_SHA', '');
    vi.useFakeTimers();
    const oldest = new Date(Date.now() - 30_000).toISOString();

    reportQueue(0);
    reportQueue(2, oldest);
    reportQueue(2, oldest);
    vi.advanceTimersByTime(60_000);
    reportQueue(2, oldest);
    reportQueue(1, 'invalid');

    const pending = { layout: 'mobile', workflow: 'pos_queue', outcome: 'pending' };

    expect(payloads()).toEqual([
      { ...pending, depth: 2, oldestAgeMs: 30_000 },
      { ...pending, depth: 2, oldestAgeMs: 90_000 },
      { ...pending, depth: 1 },
    ]);
  });

  it.each(['abc1234', 'A'.repeat(40)])('keeps events without an invalid revision %s', async revision => {
    vi.stubEnv('VITE_RELEASE_SHA', revision);
    const { beginWorkflow } = await import('./workflow-events');

    beginWorkflow({ workflow: 'sales_invoice' })('success');
    expect(payloads()).toEqual([
      { workflow: 'sales_invoice', layout: 'mobile', outcome: 'started' },
      { workflow: 'sales_invoice', layout: 'mobile', outcome: 'success', durationMs: expect.any(Number) },
    ]);
  });

  it('reserves both events per attempt during a backlog and resumes on a fresh minute', async () => {
    const { beginWorkflow, reportQueue } = await import('./workflow-events');

    vi.useFakeTimers();
    network.onLine = false;

    for (let i = 0; i < 40; i += 1) {
      beginWorkflow({ workflow: 'pos_checkout', retry: false })('queued');
    }

    network.onLine = true;
    reportQueue(40, new Date().toISOString());
    const first = beginWorkflow({ workflow: 'pos_sync', retry: false });

    browser.dispatchEvent(new Event('online'));
    first('success');

    for (let i = 1; i < 40; i += 1) {
      beginWorkflow({ workflow: 'pos_sync', retry: false })(i % 2 ? 'failure' : 'success');
    }

    const syncCount = (outcome: string) => payloads().filter(event => event.workflow === 'pos_sync' && event.outcome === outcome).length;

    expect(syncCount('started')).toBe(40);
    expect(syncCount('success')).toBe(20);
    expect(syncCount('failure')).toBe(20);

    for (let i = 0; i < 30; i += 1) {
      beginWorkflow({ workflow: 'pos_sync', retry: true })('success');
    }

    expect(syncCount('started')).toBe(syncCount('success') + syncCount('failure'));
    expect(post).toHaveBeenCalledTimes(119);
    vi.advanceTimersByTime(60_000);
    beginWorkflow({ workflow: 'sales_invoice' })('failure');
    expect(post).toHaveBeenCalledTimes(121);
  });

  it('keeps space for pending outcomes across a minute boundary', async () => {
    const { beginWorkflow } = await import('./workflow-events');

    vi.useFakeTimers();
    const finish = beginWorkflow({ workflow: 'sales_invoice' });

    vi.advanceTimersByTime(60_000);

    for (let i = 0; i < 60; i += 1) {
      beginWorkflow({ workflow: 'pos_sync', retry: false })('success');
    }

    finish('success');
    expect(post).toHaveBeenCalledTimes(120);
    expect(payloads().at(-1)).toMatchObject({ workflow: 'sales_invoice', outcome: 'success' });
  });
});
