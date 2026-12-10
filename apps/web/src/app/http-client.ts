import { getActiveBranchId } from './active-branch';

export type ApiClientErrorCode = 'emptyResponse' | 'invalidJson' | 'httpStatus' | 'networkError';

export interface ApiClientErrorInfo {
  code: ApiClientErrorCode;
  params: { status: number };
}

export class ApiHttpError extends Error {
  readonly status: number;

  readonly code?: ApiClientErrorCode;

  readonly params?: { status: number };

  readonly requestId?: string;

  constructor(message: string, status: number, info?: ApiClientErrorInfo, requestId?: string) {
    super(message);
    this.name = 'ApiHttpError';
    this.status = status;
    this.code = info?.code;
    this.params = info?.params;
    this.requestId = requestId;
  }
}

function clientError(code: ApiClientErrorCode, status: number): ApiClientErrorInfo {
  return { code, params: { status } };
}

export interface BranchRequestInit extends RequestInit {
  branchId?: string | null;
}

function withBranchHeader(init?: BranchRequestInit): RequestInit | undefined {
  const { branchId, ...rest } = init ?? {};
  const resolved = branchId === undefined ? getActiveBranchId() : branchId;

  if (!resolved) {
    return init ? rest : undefined;
  }

  const headers = new Headers(rest.headers);

  headers.set('X-Branch-Id', resolved);

  return { ...rest, headers };
}

export async function fetchWithNetworkError(input: RequestInfo | URL, init?: BranchRequestInit): Promise<Response> {
  try {
    return await fetch(input, withBranchHeader(init));
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw err;
    }

    throw new ApiHttpError(err instanceof Error ? err.message : 'Network error', 0, clientError('networkError', 0));
  }
}

interface ErrorPayload {
  error?: string | { message?: string; issues?: Array<{ message?: string }> };
  message?: string;
  requestId?: string;
}

function extractApiError(parsed: ErrorPayload): string | null {
  if (typeof parsed.error === 'string' && parsed.error.trim().length > 0) {
    return parsed.error;
  }

  if (parsed.error && typeof parsed.error === 'object') {
    const firstIssue = parsed.error.issues?.[0]?.message;

    if (typeof firstIssue === 'string' && firstIssue.trim().length > 0) {
      return firstIssue;
    }

    if (typeof parsed.error.message === 'string' && parsed.error.message.trim().length > 0) {
      return parsed.error.message;
    }
  }

  if (typeof parsed.message === 'string' && parsed.message.trim().length > 0) {
    return parsed.message;
  }

  return null;
}

export function serverErrorMessage(text: string): string | null {
  try {
    const parsed: unknown = JSON.parse(text);

    return parsed && typeof parsed === 'object' ? extractApiError(parsed as ErrorPayload) : null;
  } catch {
    return null;
  }
}

export async function requestJson<T>(path: string, init?: BranchRequestInit): Promise<T> {
  const headers = new Headers(init?.headers);

  if (!headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const response = await fetchWithNetworkError(path, {
    credentials: 'include',
    ...init,
    headers,
  });

  const headerRequestId = response.headers.get('X-Request-Id') ?? undefined;
  const text = await response.text();

  if (!text) {
    if (!response.ok) {
      throw new ApiHttpError(
        `API error (${response.status}): empty response`,
        response.status,
        clientError('emptyResponse', response.status),
        headerRequestId,
      );
    }

    return {} as T;
  }

  let parsed: T & ErrorPayload;

  try {
    parsed = JSON.parse(text) as T & ErrorPayload;
  } catch {
    throw new ApiHttpError(
      `API returned non-JSON (${response.status})`,
      response.status,
      clientError('invalidJson', response.status),
      headerRequestId,
    );
  }

  if (!response.ok) {
    const requestId = typeof parsed.requestId === 'string' && parsed.requestId.trim().length > 0
      ? parsed.requestId
      : headerRequestId;
    const serverMessage = extractApiError(parsed);

    if (serverMessage) {
      throw new ApiHttpError(serverMessage, response.status, undefined, requestId);
    }

    throw new ApiHttpError(
      `Request failed (${response.status})`,
      response.status,
      clientError('httpStatus', response.status),
      requestId,
    );
  }

  return parsed;
}
