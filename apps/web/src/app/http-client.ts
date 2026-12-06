export class ApiHttpError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiHttpError';
    this.status = status;
  }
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

  let parsed: T & { error?: string };

  try {
    parsed = JSON.parse(text) as T & { error?: string };
  } catch {
    throw new ApiHttpError(`API returned non-JSON (${response.status})`, response.status);
  }

  if (!response.ok) {
    throw new ApiHttpError(parsed.error ?? `Request failed (${response.status})`, response.status);
  }

  return parsed;
}
