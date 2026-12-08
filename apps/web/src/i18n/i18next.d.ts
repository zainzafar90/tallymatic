import 'i18next';
import type { AppResources } from './locales/en';

declare module 'i18next' {
  interface CustomTypeOptions {
    defaultNS: 'common';
    resources: AppResources;
    returnNull: false;
  }
}
