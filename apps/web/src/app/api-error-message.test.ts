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

  it('translates client codes in en and ur', () => {
    expect(formatApiError(empty, i18n.getFixedT('en', 'common'))).toBe('Server sent an empty response (502)');
    expect(formatApiError(empty, i18n.getFixedT('ur', 'common'))).toBe('سرور نے خالی جواب بھیجا (502)');
  });

  it('shows server messages as-is', () => {
    expect(formatApiError(new ApiHttpError('Period locked', 409), i18n.getFixedT('ur', 'common'))).toBe('Period locked');
  });

  it('apiErrorMessage translates in the active language and keeps other errors', async () => {
    const previous = i18n.language;

    await i18n.changeLanguage('ur');
    expect(apiErrorMessage(empty)).toBe('سرور نے خالی جواب بھیجا (502)');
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

  it('tags fetch rejections and translates them in ur and roman', async () => {
    const error = await requestError(new TypeError('Failed to fetch'));

    expect(error).toMatchObject({ status: 0, code: 'networkError', message: 'Failed to fetch' });
    expect(formatApiError(error, i18n.getFixedT('ur', 'common'))).toBe('نیٹ ورک کا مسئلہ۔ کنکشن چیک کر کے دوبارہ کوشش کریں۔');
    expect(formatApiError(error, i18n.getFixedT(LOCALE_META.roman.i18nCode, 'common'))).toBe('Network ka masla. Connection check kar ke dobara koshish karein.');
  });

  it('rethrows AbortError untouched', async () => {
    const abort = new DOMException('The operation was aborted.', 'AbortError');

    expect(await requestError(abort)).toBe(abort);
  });

  it('keeps server JSON messages verbatim', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'Period locked' }), { status: 409 })));

    const error = await requestJson('/api/x').catch((e: unknown) => e);

    expect(formatApiError(error, i18n.getFixedT('ur', 'common'))).toBe('Period locked');
  });
});
