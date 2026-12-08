import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatApiError } from '../../app/api-error-message';
import { ApiHttpError } from '../../app/http-client';
import { i18n, LOCALE_META } from '../../i18n';
import { downloadReportExport } from './reports.api';

const payload = { engineId: 'trial_balance', basis: 'accrual', format: 'pdf', locale: 'ur' } as const;

function stubExportResponse(body: string, status: number): void {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(body, { status })));
}

async function exportError(): Promise<unknown> {
  return downloadReportExport(payload).then(
    () => null,
    (error: unknown) => error,
  );
}

describe('downloadReportExport errors', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('throws a coded httpStatus error that translates', async () => {
    stubExportResponse('', 403);

    const error = await exportError();

    expect(error).toBeInstanceOf(ApiHttpError);
    expect(error).toMatchObject({ status: 403, code: 'httpStatus', params: { status: 403 } });
    expect(formatApiError(error, i18n.getFixedT('ur', 'common'))).toBe('درخواست ناکام (403)');
  });

  it('keeps the server JSON message', async () => {
    stubExportResponse(JSON.stringify({ error: 'Report access denied' }), 403);

    const error = await exportError();

    expect(error).toBeInstanceOf(ApiHttpError);
    expect(error).toMatchObject({ status: 403, code: undefined, message: 'Report access denied' });
  });

  it('tags fetch rejections as networkError and translates them', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))));

    const error = await exportError();

    expect(error).toMatchObject({ status: 0, code: 'networkError', message: 'Failed to fetch' });
    expect(formatApiError(error, i18n.getFixedT('ur', 'common'))).not.toContain('Failed to fetch');
    expect(formatApiError(error, i18n.getFixedT(LOCALE_META.roman.i18nCode, 'common'))).toBe('Network ka masla. Connection check kar ke dobara koshish karein.');
  });

  it('rethrows AbortError untouched', async () => {
    const abort = new DOMException('The operation was aborted.', 'AbortError');

    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(abort)));

    expect(await exportError()).toBe(abort);
  });
});
