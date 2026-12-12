import { useMemo, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { useSessionQuery } from '../auth/auth.queries';
import { viewStorageKey, type Register } from './view-preferences';

function subscribe(notify: () => void) {
  window.addEventListener('storage', notify);
  window.addEventListener('view-preferences-changed', notify);

  return () => {
    window.removeEventListener('storage', notify);
    window.removeEventListener('view-preferences-changed', notify);
  };
}

function stored(key: string) {
  try {
    return key ? window.localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

export function useViewPreference<T>(surface: Register | 'dashboard', decode: (input: unknown) => T) {
  const { t } = useTranslation('ui');
  const { data: session } = useSessionQuery();
  const key = session?.organization && session.user.id ? viewStorageKey(session.organization.id, session.user.id, surface) : '';
  const raw = useSyncExternalStore(subscribe, () => stored(key));
  const value = useMemo(() => {
    try {
      return decode(raw ? JSON.parse(raw) : null);
    } catch {
      return decode(null);
    }
  }, [decode, raw]);

  function save(next: T) {
    if (!key) {
      return false;
    }

    try {
      window.localStorage.setItem(key, JSON.stringify(next));
      window.dispatchEvent(new Event('view-preferences-changed'));

      return true;
    } catch {
      toast.error(t('views.storageError'));

      return false;
    }
  }

  return { value, save, ready: Boolean(key), key, raw };
}
