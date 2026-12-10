import { afterEach, describe, expect, it, vi } from 'vitest';
import { i18n, LOCALE_META } from '../i18n';
import { apiErrorMessage, formatApiError } from './api-error-message';
import { ApiHttpError, requestJson } from './http-client';

describe('formatApiError', () => {
  const empty = new ApiHttpError('API error (502): empty response', 502, { code: 'emptyResponse', params: { status: 502 } });

  it('keeps the diagnostic message and sets a stable code', () => {
    expect(empty.message).toBe('API error (502): empty response');
    expect(empty.code).toBe('emptyResponse');
  });

  it('translates client codes in en and roman', () => {
    expect(formatApiError(empty, i18n.getFixedT('en', 'common'))).toBe('Server sent an empty response (502)');
    expect(formatApiError(empty, i18n.getFixedT(LOCALE_META.roman.i18nCode, 'common'))).toBe('Server ne khaali jawab diya (502)');
  });

  it('shows server messages as-is', () => {
    expect(formatApiError(new ApiHttpError('Period locked', 409), i18n.getFixedT('en', 'common'))).toBe('Period locked');
  });

  it('apiErrorMessage translates in the active language and keeps other errors', async () => {
    const previous = i18n.language;

    await i18n.changeLanguage(LOCALE_META.roman.i18nCode);
    expect(apiErrorMessage(empty)).toBe('Server ne khaali jawab diya (502)');
    expect(apiErrorMessage(new Error('Period locked'))).toBe('Period locked');
    await i18n.changeLanguage(previous);
  });
});

describe('requestJson network errors', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function requestError(rejection: Error): Promise<unknown> {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(rejection)));

    return requestJson('/api/x').then(
      () => null,
      (error: unknown) => error,
    );
  }

  it('tags fetch rejections and translates them in en and roman', async () => {
    const error = await requestError(new TypeError('Failed to fetch'));

    expect(error).toMatchObject({ status: 0, code: 'networkError', message: 'Failed to fetch' });
    expect(formatApiError(error, i18n.getFixedT(LOCALE_META.roman.i18nCode, 'common'))).toBe('Network ka masla. Connection check kar ke dobara koshish karein.');
  });

  it('rethrows AbortError untouched', async () => {
    const abort = new DOMException('The operation was aborted.', 'AbortError');

    expect(await requestError(abort)).toBe(abort);
  });

  it('keeps server JSON messages verbatim and attaches short request ref only for 5xx errors', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'Period locked', requestId: 'req-409-1234' }), { status: 409 })));

    const err409 = await requestJson('/api/x').catch((e: unknown) => e);

    expect(formatApiError(err409, i18n.getFixedT('en', 'common'))).toBe('Period locked');

    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: 'Internal server error', requestId: '98765432-abcd-ef00' }), {
            status: 500,
            headers: { 'X-Request-Id': '98765432-abcd-ef00' },
          }),
      ),
    );

    const err500 = await requestJson('/api/x').catch((e: unknown) => e);

    expect(err500).toMatchObject({ status: 500, requestId: '98765432-abcd-ef00' });
    expect(formatApiError(err500, i18n.getFixedT('en', 'common'))).toBe('Internal server error (Ref: 98765432)');
  });
});
