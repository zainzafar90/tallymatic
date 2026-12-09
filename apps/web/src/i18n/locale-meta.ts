export type AppLocale = 'en' | 'roman';

export interface LocaleMeta {
  code: AppLocale;
  i18nCode: string;
  htmlLang: string;
  intlTag: string;
  nativeName: string;
  shortLabel: string;
  currencyPrefix: string;
}

export const APP_LOCALES: readonly AppLocale[] = ['en', 'roman'];
export const LOCALE_STORAGE_KEY = 'tallymatic-locale';

/* ur-Latn pins Urdu plural rules for Roman Urdu */
export const LOCALE_META: Record<AppLocale, LocaleMeta> = {
  en: {
    code: 'en',
    i18nCode: 'en',
    htmlLang: 'en',
    intlTag: 'en-PK',
    nativeName: 'English',
    shortLabel: 'EN',
    currencyPrefix: 'PKR',
  },
  roman: {
    code: 'roman',
    i18nCode: 'ur-Latn',
    htmlLang: 'ur-Latn',
    intlTag: 'en-PK',
    nativeName: 'Roman Urdu',
    shortLabel: 'Roman',
    currencyPrefix: 'Rs.',
  },
};

export function documentAttributes(locale: AppLocale): { dir: 'ltr'; lang: string } {
  return { dir: 'ltr', lang: LOCALE_META[locale].htmlLang };
}

/* legacy stored 'ur' resolves to roman */
export function normalizeLocale(value: unknown): AppLocale {
  if (value === 'ur') {
    return 'roman';
  }

  return isAppLocale(value) ? value : 'en';
}

export function isAppLocale(value: unknown): value is AppLocale {
  return value === 'en' || value === 'roman';
}

export function getLocaleMeta(locale: AppLocale): LocaleMeta {
  return LOCALE_META[locale];
}

export function nextLocaleInCycle(current: AppLocale): AppLocale {
  const index = APP_LOCALES.indexOf(current);

  return APP_LOCALES[(index + 1) % APP_LOCALES.length] ?? 'en';
}

export function localeFromI18nCode(code: string | undefined): AppLocale {
  const match = APP_LOCALES.find((locale) => LOCALE_META[locale].i18nCode === code);

  return match ?? 'en';
}

export function readStoredLocale(): AppLocale {
  if (typeof window === 'undefined') {
    return 'en';
  }

  return normalizeLocale(window.localStorage.getItem(LOCALE_STORAGE_KEY));
}
