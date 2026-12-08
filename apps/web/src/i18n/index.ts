import i18next, { type i18n as I18nInstance } from 'i18next';
import { initReactI18next } from 'react-i18next';
import { enResources, type AppResources } from './locales/en';
import { romanResources } from './locales/roman';
import { urResources } from './locales/ur';
import { documentAttributes, LOCALE_META, readStoredLocale, type AppLocale } from './locale-meta';

export {
  APP_LOCALES,
  LOCALE_META,
  LOCALE_STORAGE_KEY,
  documentAttributes,
  getLocaleMeta,
  isAppLocale,
  localeFromI18nCode,
  nextLocaleInCycle,
  type AppLocale,
  type LocaleMeta,
} from './locale-meta';
export type { AppResources } from './locales/en';

export const LOCALE_RESOURCES: Record<AppLocale, AppResources> = {
  en: enResources,
  roman: romanResources,
  ur: urResources,
};

export const i18n: I18nInstance = i18next.createInstance();

void i18n.use(initReactI18next).init({
  resources: {
    [LOCALE_META.en.i18nCode]: enResources,
    [LOCALE_META.roman.i18nCode]: romanResources,
    [LOCALE_META.ur.i18nCode]: urResources,
  },
  lng: LOCALE_META[readStoredLocale()].i18nCode,
  fallbackLng: LOCALE_META.en.i18nCode,
  load: 'currentOnly',
  ns: Object.keys(enResources),
  defaultNS: 'common',
  interpolation: { escapeValue: false },
  returnNull: false,
  initAsync: false,
});

export function applyDocumentLocale(locale: AppLocale): void {
  if (typeof document === 'undefined') {
    return;
  }

  const { dir, lang } = documentAttributes(locale);

  document.documentElement.dir = dir;
  document.documentElement.lang = lang;
  document.title = i18n.getFixedT(LOCALE_META[locale].i18nCode, 'nav')('documentTitle');
}

applyDocumentLocale(readStoredLocale());

export function changeAppLocale(locale: AppLocale): Promise<unknown> {
  return i18n.changeLanguage(LOCALE_META[locale].i18nCode);
}
