import i18next, { type i18n as I18nInstance } from 'i18next';
import { initReactI18next } from 'react-i18next';
import { enResources } from './locales/en';
import { documentAttributes, LOCALE_META, readStoredLocale, type AppLocale } from './locale-meta';

export {
  APP_LOCALES,
  LOCALE_META,
  LOCALE_STORAGE_KEY,
  documentAttributes,
  getLocaleMeta,
  isAppLocale,
  localeFromI18nCode,
  normalizeLocale,
  nextLocaleInCycle,
  type AppLocale,
  type LocaleMeta,
} from './locale-meta';
export type { AppResources } from './locales/en';

export const i18n: I18nInstance = i18next.createInstance();

const loadedLocales = new Set<AppLocale>(['en']);
let romanLoadPromise: Promise<void> | null = null;

void i18n.use(initReactI18next).init({
  resources: {
    [LOCALE_META.en.i18nCode]: enResources,
  },
  lng: LOCALE_META.en.i18nCode,
  fallbackLng: LOCALE_META.en.i18nCode,
  load: 'currentOnly',
  ns: Object.keys(enResources),
  defaultNS: 'common',
  interpolation: { escapeValue: false },
  returnNull: false,
  initAsync: false,
});

export async function ensureLocaleLoaded(locale: AppLocale): Promise<void> {
  if (loadedLocales.has(locale)) {
    return;
  }

  if (locale === 'roman') {
    if (!romanLoadPromise) {
      romanLoadPromise = import('./locales/roman')
        .then(({ romanResources }) => {
          const code = LOCALE_META.roman.i18nCode;

          for (const [ns, bundle] of Object.entries(romanResources)) {
            i18n.addResourceBundle(code, ns, bundle, true, true);
          }

          loadedLocales.add('roman');
        })
        .catch((err) => {
          romanLoadPromise = null;
          throw err;
        });
    }

    await romanLoadPromise;
  }
}

export function applyDocumentLocale(locale: AppLocale): void {
  if (typeof document === 'undefined') {
    return;
  }

  const { dir, lang } = documentAttributes(locale);

  document.documentElement.dir = dir;
  document.documentElement.lang = lang;
  document.title = i18n.getFixedT(LOCALE_META[locale].i18nCode, 'nav')('documentTitle');
}

const initialLocale = readStoredLocale();

applyDocumentLocale(initialLocale);

export async function initStoredLocale(): Promise<void> {
  if (initialLocale === 'en') {
    return;
  }

  await ensureLocaleLoaded(initialLocale);
  await i18n.changeLanguage(LOCALE_META[initialLocale].i18nCode);
  applyDocumentLocale(initialLocale);
}

export async function changeAppLocale(locale: AppLocale): Promise<unknown> {
  await ensureLocaleLoaded(locale);

  return i18n.changeLanguage(LOCALE_META[locale].i18nCode);
}
