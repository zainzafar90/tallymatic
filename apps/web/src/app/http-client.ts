export async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });

  const text = await response.text();
  if (!text) {
    if (!response.ok) {
      throw new Error(`API error (${response.status}): empty response`);
    }
    return {} as T;
  }

  let parsed: T & { error?: string };
  try {
    parsed = JSON.parse(text) as T & { error?: string };
  } catch {
    throw new Error(`API returned non-JSON (${response.status})`);
  }

  if (!response.ok) {
    throw new Error(parsed.error ?? `Request failed (${response.status})`);
  }
  return parsed;
}
