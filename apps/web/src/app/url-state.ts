import { useCallback, useEffect, useState } from 'react';

function readParam(key: string, fallback: string): string {
  if (typeof window === 'undefined') {
    return fallback;
  }

  return new URLSearchParams(window.location.search).get(key) ?? fallback;
}

export function useUrlParam(
  key: string,
  fallback: string,
  options?: { push?: boolean }
): [string, (next: string) => void] {
  const [value, setValue] = useState<string>(() => readParam(key, fallback));
  const shouldPush = Boolean(options?.push);

  useEffect(() => {
    function handlePopState() {
      setValue(readParam(key, fallback));
    }

    window.addEventListener('popstate', handlePopState);

    return () => window.removeEventListener('popstate', handlePopState);
  }, [key, fallback]);

  const updateValue = useCallback(
    (next: string) => {
      setValue(next);

      if (typeof window === 'undefined') {
        return;
      }

      const params = new URLSearchParams(window.location.search);

      if (!next || next === fallback) {
        params.delete(key);
      } else {
        params.set(key, next);
      }

      const query = params.toString();
      const nextUrl = query ? `${window.location.pathname}?${query}` : window.location.pathname;

      if (shouldPush) {
        window.history.pushState(null, '', nextUrl);
      } else {
        window.history.replaceState(null, '', nextUrl);
      }
    },
    [key, fallback, shouldPush]
  );

  return [value, updateValue];
}
