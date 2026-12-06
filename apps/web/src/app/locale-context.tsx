import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import {
  getDictionary,
  nextLocaleInCycle,
  type AppLocale,
  type LocaleDictionary,
} from './i18n';

interface LocaleContextValue {
  locale: AppLocale;
  t: LocaleDictionary;
  setLocale: (next: AppLocale) => void;
  cycleLocale: () => void;
}

const LocaleContext = createContext<LocaleContextValue | null>(null);
const STORAGE_KEY = 'tallymatic-locale';

function readInitialLocale(): AppLocale {
  if (typeof window === 'undefined') {
    return 'roman';
  }

  const saved = window.localStorage.getItem(STORAGE_KEY);

  if (saved === 'en' || saved === 'roman' || saved === 'ur') {
    return saved;
  }

  return 'en';
}

export function LocaleProvider({ children }: { children: ReactNode }) {
  const [locale, setLocale] = useState<AppLocale>(readInitialLocale);
  const t = getDictionary(locale);

  useEffect(() => {
    document.documentElement.dir = t.isRtl ? 'rtl' : 'ltr';
    document.documentElement.lang = locale === 'ur' ? 'ur' : 'en';
    window.localStorage.setItem(STORAGE_KEY, locale);
  }, [locale, t.isRtl]);

  function cycleLocale() {
    setLocale((current) => nextLocaleInCycle(current));
  }

  return (
    <LocaleContext.Provider value={{ locale, t, setLocale, cycleLocale }}>
      {children}
    </LocaleContext.Provider>
  );
}

export function useLocale(): LocaleContextValue {
  const ctx = useContext(LocaleContext);

  if (!ctx) {
    throw new Error('useLocale must be used inside LocaleProvider');
  }

  return ctx;
}
