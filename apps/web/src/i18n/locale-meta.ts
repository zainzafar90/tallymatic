export type AppLocale = 'en' | 'roman' | 'ur';

export interface LocaleMeta {
  code: AppLocale;
  i18nCode: string;
  htmlLang: string;
  intlTag: string;
  nativeName: string;
  shortLabel: string;
  isRtl: boolean;
  currencyPrefix: string;
}

export const APP_LOCALES: readonly AppLocale[] = ['en', 'roman', 'ur'];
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
    isRtl: false,
    currencyPrefix: 'PKR',
  },
  roman: {
    code: 'roman',
    i18nCode: 'ur-Latn',
    htmlLang: 'ur-Latn',
    intlTag: 'en-PK',
    nativeName: 'Roman Urdu',
    shortLabel: 'Roman',
    isRtl: false,
    currencyPrefix: 'Rs.',
  },
  ur: {
    code: 'ur',
    i18nCode: 'ur',
    htmlLang: 'ur',
    intlTag: 'ur-PK-u-nu-latn',
    nativeName: 'اردو',
    shortLabel: 'اردو',
    isRtl: true,
    currencyPrefix: 'روپے',
  },
};

export function documentAttributes(locale: AppLocale): { dir: 'rtl' | 'ltr'; lang: string } {
  const meta = LOCALE_META[locale];

  return { dir: meta.isRtl ? 'rtl' : 'ltr', lang: meta.htmlLang };
}

export function isAppLocale(value: unknown): value is AppLocale {
  return value === 'en' || value === 'roman' || value === 'ur';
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

  const saved = window.localStorage.getItem(LOCALE_STORAGE_KEY);

  return isAppLocale(saved) ? saved : 'en';
}
