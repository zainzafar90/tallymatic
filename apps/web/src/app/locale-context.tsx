import { useLayoutEffect, type ReactNode } from 'react';
import { I18nextProvider, useTranslation } from 'react-i18next';
import {
  applyDocumentLocale,
  changeAppLocale,
  i18n,
  LOCALE_META,
  LOCALE_STORAGE_KEY,
  localeFromI18nCode,
  nextLocaleInCycle,
  type AppLocale,
} from '../i18n';

export interface LocaleState {
  locale: AppLocale;
  isRtl: boolean;
  shortLabel: string;
  nativeName: string;
  currencyPrefix: string;
  setLocale: (next: AppLocale) => void;
  cycleLocale: () => void;
}

function LocaleDocumentSync() {
  const { locale } = useLocale();

  useLayoutEffect(() => {
    applyDocumentLocale(locale);
    window.localStorage.setItem(LOCALE_STORAGE_KEY, locale);
  }, [locale]);

  return null;
}

export function LocaleProvider({ children }: { children: ReactNode }) {
  return (
    <I18nextProvider i18n={i18n}>
      <LocaleDocumentSync />
      {children}
    </I18nextProvider>
  );
}

export function useLocale(): LocaleState {
  const { i18n: instance } = useTranslation();
  const locale = localeFromI18nCode(instance.language);
  const meta = LOCALE_META[locale];

  function setLocale(next: AppLocale) {
    void changeAppLocale(next);
  }

  return {
    locale,
    isRtl: meta.isRtl,
    shortLabel: meta.shortLabel,
    nativeName: meta.nativeName,
    currencyPrefix: meta.currencyPrefix,
    setLocale,
    cycleLocale: () => setLocale(nextLocaleInCycle(locale)),
  };
}
