import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ApiHttpError } from '../../app/http-client';
import { queryKeys } from '../../app/query-keys';
import { changeAppLocale } from '../../i18n';
import { PublicKhataPage } from './public-khata-page';
import { fetchPublicKhata } from './public-khata.api';

async function renderWithError(error: Error): Promise<string> {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryOnMount: false } } });

  await client.prefetchQuery({ queryKey: queryKeys.publicKhata('tok'), queryFn: () => Promise.reject(error) });

  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <PublicKhataPage token="tok" />
    </QueryClientProvider>,
  );
}

describe('PublicKhataPage load error (roman)', () => {
  beforeAll(async () => {
    await changeAppLocale('roman');
  });

  afterAll(async () => {
    await changeAppLocale('en');
  });

  it('translates coded client errors', async () => {
    const html = await renderWithError(
      new ApiHttpError('API error (502): empty response', 502, { code: 'emptyResponse', params: { status: 502 } }),
    );

    expect(html).toContain('Server ne khaali jawab diya (502)');
    expect(html).not.toContain('API error (502)');
  });

  it('shows server messages as-is', async () => {
    expect(await renderWithError(new ApiHttpError('Link revoked', 410))).toContain('Link revoked');
  });

  it('translates fetch rejections instead of showing the browser message', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))));

    const error = await fetchPublicKhata('tok').then(
      () => new Error('expected rejection'),
      (e: unknown) => e as Error,
    );
    const html = await renderWithError(error);

    expect(html).toContain('Network ka masla');
    expect(html).not.toContain('Failed to fetch');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });
});
