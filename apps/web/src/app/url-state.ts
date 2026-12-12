import { useCallback, useEffect, useState, useSyncExternalStore, useTransition } from 'react';
import type { AppSection } from './nav-items';
import { buildNavUrl, parseNavUrl, type NavParams } from './nav-params';

function readParam(key: string, fallback: string): string {
  if (typeof window === 'undefined') {
    return fallback;
  }

  return new URLSearchParams(window.location.search).get(key) ?? fallback;
}

function subscribeToParams(onChange: () => void) {
  window.addEventListener('popstate', onChange);
  window.addEventListener('tezaccount:params', onChange);

  return () => {
    window.removeEventListener('popstate', onChange);
    window.removeEventListener('tezaccount:params', onChange);
  };
}

export function useUrlParam(
  key: string,
  fallback: string,
  options?: { push?: boolean }
): [string, (next: string) => void] {
  const value = useSyncExternalStore(subscribeToParams, () => readParam(key, fallback), () => fallback);
  const shouldPush = Boolean(options?.push);

  const updateValue = useCallback(
    (next: string) => {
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

      window.dispatchEvent(new Event('tezaccount:params'));
    },
    [key, fallback, shouldPush]
  );

  return [value, updateValue];
}

export function useAppNavigation() {
  const [isNavigating, startTransition] = useTransition();
  const [navState, setNavState] = useState<{ section: AppSection; params: NavParams; seq: number }>(() => {
    if (typeof window === 'undefined') {
      return { section: 'dashboard', params: {}, seq: 1 };
    }

    const initial = parseNavUrl(window.location.pathname, window.location.search);

    if (initial.isLegacy) {
      window.history.replaceState(null, '', buildNavUrl(initial.section, initial.params));
    }

    return { section: initial.section, params: initial.params, seq: 1 };
  });
  const [pendingSection, setPendingSection] = useState<AppSection | null>(null);

  useEffect(() => {
    function handlePopState() {
      const parsed = parseNavUrl(window.location.pathname, window.location.search);

      setPendingSection(parsed.section);
      startTransition(() => {
        setNavState((prev) => ({ section: parsed.section, params: parsed.params, seq: prev.seq + 1 }));
        setPendingSection(null);
      });
    }

    window.addEventListener('popstate', handlePopState);

    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const navigate = useCallback((section: AppSection, params?: NavParams) => {
    const cleanParams = params ?? {};

    if (typeof window !== 'undefined') {
      window.history.pushState(null, '', buildNavUrl(section, cleanParams));
    }

    setPendingSection(section);
    startTransition(() => {
      setNavState((prev) => ({ section, params: cleanParams, seq: prev.seq + 1 }));
      setPendingSection(null);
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
    displaySection: isNavigating && pendingSection ? pendingSection : navState.section,
    navParams: navState.params,
    navSeq: navState.seq,
    isNavigating,
    navigate,
    clearAction,
  };
}
