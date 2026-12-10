import { afterEach, describe, expect, it, vi } from 'vitest';
import { reportClientException, resetClientErrorReporterForTest } from './client-error-reporter';
import { ApiHttpError } from './http-client';

describe('client-error-reporter', () => {
  afterEach(() => {
    resetClientErrorReporterForTest();
    vi.unstubAllGlobals();
  });

  it('reports runtime errors with apiRequestId and deduplicates identical bursts', () => {
    const fetchMock = vi.fn<(input: string, init?: RequestInit) => Promise<Response>>(
      async () => new Response(JSON.stringify({ ok: true }), { status: 202 })
    );

    vi.stubGlobal('window', { location: { pathname: '/fx' } });
    vi.stubGlobal('fetch', fetchMock);

    const err = new ApiHttpError('Internal server error', 500, undefined, 'req-abcd1234');

    reportClientException({ source: 'react_boundary', error: err, componentStack: 'at FxPage' });
    reportClientException({ source: 'react_boundary', error: err, componentStack: 'at FxPage' });

    expect(fetchMock).toHaveBeenCalledTimes(1);

    const firstCall = fetchMock.mock.calls[0];
    const url = firstCall?.[0];
    const init = firstCall?.[1];
    const parsed = JSON.parse(String(init?.body)) as Record<string, unknown>;

    expect(url).toBe('/api/public/client-errors');
    expect(parsed).toMatchObject({
      source: 'react_boundary',
      name: 'ApiHttpError',
      message: 'Internal server error',
      route: '/fx',
      apiRequestId: 'req-abcd1234',
      componentStack: 'at FxPage',
    });
  });

  it('ignores AbortError and ResizeObserver loop noise', () => {
    const fetchMock = vi.fn(async () => new Response('', { status: 202 }));

    vi.stubGlobal('window', { location: { pathname: '/sales' } });
    vi.stubGlobal('fetch', fetchMock);

    const abort = new Error('aborted');

    abort.name = 'AbortError';
    reportClientException({ source: 'unhandled_rejection', error: abort });
    reportClientException({ source: 'window_error', error: new Error('ResizeObserver loop completed with undelivered notifications') });

    expect(fetchMock).not.toHaveBeenCalled();
  });
});
