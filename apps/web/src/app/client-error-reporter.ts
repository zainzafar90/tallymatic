import { ApiHttpError } from './http-client';

export type ClientExceptionSource = 'react_boundary' | 'window_error' | 'unhandled_rejection';

export interface ReportClientExceptionInput {
  source: ClientExceptionSource;
  error: unknown;
  componentStack?: string;
}

const MAX_REPORTS_PER_SESSION = 10;
const DEDUPE_WINDOW_MS = 10_000;

let sentCount = 0;
let handlersInstalled = false;
const recentFingerprints = new Map<string, number>();

function trimText(value: string | undefined, maxLen: number): string | undefined {
  if (!value) {
    return undefined;
  }

  return value.length > maxLen ? value.slice(0, maxLen) : value;
}

function isIgnorableClientError(error: unknown, message: string): boolean {
  if (error instanceof Error && error.name === 'AbortError') {
    return true;
  }

  return message.includes('ResizeObserver loop');
}

function normalizeError(error: unknown): { name: string; message: string; stack?: string; apiRequestId?: string } {
  if (error instanceof ApiHttpError) {
    return {
      name: error.name,
      message: error.message || `API error (${error.status})`,
      stack: trimText(error.stack, 4000),
      apiRequestId: error.requestId,
    };
  }

  if (error instanceof Error) {
    return {
      name: error.name || 'Error',
      message: error.message || 'Unknown error',
      stack: trimText(error.stack, 4000),
    };
  }

  return {
    name: 'UnhandledValue',
    message: typeof error === 'string' && error.trim().length > 0 ? error : String(error),
  };
}

function sanitizeClientRoute(pathname: string): string {
  return pathname.replace(/^(\/khata\/)[^/?#]+/i, '$1:token');
}

export function resetClientErrorReporterForTest(): void {
  sentCount = 0;
  recentFingerprints.clear();
}

export function reportClientException(input: ReportClientExceptionInput): void {
  if (typeof window === 'undefined' || typeof fetch !== 'function') {
    return;
  }

  if (sentCount >= MAX_REPORTS_PER_SESSION) {
    return;
  }

  const normalized = normalizeError(input.error);

  if (isIgnorableClientError(input.error, normalized.message)) {
    return;
  }

  const fingerprint = `${input.source}:${normalized.name}:${normalized.message.slice(0, 160)}`;
  const now = Date.now();
  const lastSeen = recentFingerprints.get(fingerprint);

  if (lastSeen !== undefined && now - lastSeen < DEDUPE_WINDOW_MS) {
    return;
  }

  recentFingerprints.set(fingerprint, now);
  sentCount += 1;

  const payload = {
    source: input.source,
    name: trimText(normalized.name, 120) ?? 'Error',
    message: trimText(normalized.message, 600) ?? 'Unknown error',
    stack: normalized.stack,
    componentStack: trimText(input.componentStack, 2000),
    route: trimText(sanitizeClientRoute(window.location.pathname), 240),
    apiRequestId: trimText(normalized.apiRequestId, 64),
  };

  void fetch('/api/public/client-errors', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    keepalive: true,
  }).catch(() => undefined);
}

export function installGlobalErrorHandlers(): void {
  if (typeof window === 'undefined' || handlersInstalled) {
    return;
  }

  handlersInstalled = true;

  window.addEventListener('error', (event) => {
    reportClientException({
      source: 'window_error',
      error: event.error ?? new Error(event.message || 'Window runtime error'),
    });
  });

  window.addEventListener('unhandledrejection', (event) => {
    reportClientException({
      source: 'unhandled_rejection',
      error: event.reason,
    });
  });
}
