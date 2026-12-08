import { useCallback, useEffect, useState, useTransition } from 'react';
import type { AppSection } from './nav-items';
import { buildNavSearch, parseNavSearch, type NavParams } from './nav-params';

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

export function useAppNavigation() {
  const [isNavigating, startTransition] = useTransition();
  const [navState, setNavState] = useState<{ section: AppSection; params: NavParams; seq: number }>(() => {
    const initial = parseNavSearch(typeof window === 'undefined' ? '' : window.location.search);

    return { ...initial, seq: 1 };
  });

  useEffect(() => {
    function handlePopState() {
      const parsed = parseNavSearch(window.location.search);

      startTransition(() => {
        setNavState((prev) => ({ ...parsed, seq: prev.seq + 1 }));
      });
    }

    window.addEventListener('popstate', handlePopState);

    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const navigate = useCallback((section: AppSection, params?: NavParams) => {
    const cleanParams = params ?? {};

    if (typeof window !== 'undefined') {
      const search = buildNavSearch(section, cleanParams);

      window.history.pushState(null, '', `${window.location.pathname}${search}`);
    }

    startTransition(() => {
      setNavState((prev) => ({ section, params: cleanParams, seq: prev.seq + 1 }));
    });
  }, []);

  const clearAction = useCallback(() => {
    if (typeof window !== 'undefined') {
      const qs = new URLSearchParams(window.location.search);

      if (qs.has('action')) {
        qs.delete('action');
        const query = qs.toString();
        const nextUrl = query ? `${window.location.pathname}?${query}` : window.location.pathname;

        window.history.replaceState(null, '', nextUrl);
      }
    }

    setNavState((prev) => {
      if (!prev.params.action) {
        return prev;
      }

      const nextParams: NavParams = { ...prev.params };

      delete nextParams.action;

      return { ...prev, params: nextParams };
    });
  }, []);

  return {
    activeSection: navState.section,
    navParams: navState.params,
    navSeq: navState.seq,
    isNavigating,
    navigate,
    clearAction,
  };
}
