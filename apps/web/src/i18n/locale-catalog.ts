import { enResources, type AppResources } from './locales/en';
import { romanResources } from './locales/roman';
import type { AppLocale } from './locale-meta';

export const LOCALE_RESOURCES: Record<AppLocale, AppResources> = {
  en: enResources,
  roman: romanResources,
};
