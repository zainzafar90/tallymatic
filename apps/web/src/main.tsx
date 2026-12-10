import React, { lazy, Suspense } from 'react';
import ReactDOM from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AppShell } from './app/app-shell';
import { installGlobalErrorHandlers } from './app/client-error-reporter';
import { LocaleProvider } from './app/locale-context';
import { LoadingStatementFallback } from './app/loading-statement-fallback';
import { SectionErrorBoundary } from './app/section-error-boundary';
import { ThemeProvider } from './app/theme-provider';
import { applyDocumentLocale, i18n, initStoredLocale, localeFromI18nCode } from './i18n';
import './index.css';

const PublicKhataPage = lazy(() =>
  import('./features/public-khata/public-khata-page').then((mod) => ({ default: mod.PublicKhataPage }))
);

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      gcTime: 10 * 60_000,
      refetchOnWindowFocus: false,
    },
  },
});

const publicMatch = window.location.pathname.match(/^\/khata\/([^/]+)\/?$/);
const publicToken = publicMatch?.[1] ? decodeURIComponent(publicMatch[1]) : null;
const rootElement = document.getElementById('root');

async function mountApp() {
  if (!rootElement) {
    return;
  }

  installGlobalErrorHandlers();
  await initStoredLocale();
  applyDocumentLocale(localeFromI18nCode(i18n.language));

  ReactDOM.createRoot(rootElement).render(
    <React.StrictMode>
      <ThemeProvider>
        <LocaleProvider>
          <QueryClientProvider client={queryClient}>
            <SectionErrorBoundary resetKey="root">
              {publicToken ? (
                <Suspense fallback={<LoadingStatementFallback />}>
                  <PublicKhataPage token={publicToken} />
                </Suspense>
              ) : (
                <AppShell />
              )}
            </SectionErrorBoundary>
          </QueryClientProvider>
        </LocaleProvider>
      </ThemeProvider>
    </React.StrictMode>
  );
}

void mountApp();
