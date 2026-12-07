export class ApiHttpError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiHttpError';
    this.status = status;
  }
}

interface ErrorPayload {
  error?: string | { message?: string; issues?: Array<{ message?: string }> };
  message?: string;
}

function extractApiError(parsed: ErrorPayload, status: number): string {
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

  return `Request failed (${status})`;
}

export async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);

  if (!headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const response = await fetch(path, {
    credentials: 'include',
    ...init,
    headers,
  });

  const text = await response.text();

  if (!text) {
    if (!response.ok) {
      throw new ApiHttpError(`API error (${response.status}): empty response`, response.status);
    }

    return {} as T;
  }

  let parsed: T & ErrorPayload;

  try {
    parsed = JSON.parse(text) as T & ErrorPayload;
  } catch {
    throw new ApiHttpError(`API returned non-JSON (${response.status})`, response.status);
  }

  if (!response.ok) {
    throw new ApiHttpError(extractApiError(parsed, response.status), response.status);
  }

  return parsed;
}
