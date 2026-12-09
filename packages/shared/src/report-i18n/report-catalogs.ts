import en from './reports-en.json';
import roman from './reports-roman.json';

export const REPORT_LOCALES = ['en', 'roman'] as const;
export type ReportLocale = (typeof REPORT_LOCALES)[number];
export type ReportsCatalog = typeof en;
/* legacy ur exports resolve to roman */
export function normalizeReportLocale(value: unknown): unknown {
  return value === 'ur' ? 'roman' : value;
}

export type ReportLookupParams = Record<string, string | number>;
export type ReportLookup = (key: string, fallback: string, params?: ReportLookupParams) => string;

type CatalogTree = { [key: string]: string | CatalogTree };

export const REPORT_CATALOGS = { en, roman } satisfies Record<ReportLocale, ReportsCatalog>;

const PLURAL_TAGS: Record<ReportLocale, string> = { en: 'en', roman: 'ur' };

function resolveCatalogKey(tree: CatalogTree, key: string): string | undefined {
  let node: string | CatalogTree | undefined = tree;

  for (const part of key.split('.')) {
    node = typeof node === 'object' ? node[part] : undefined;
  }

  return typeof node === 'string' ? node : undefined;
}

function interpolate(template: string, params: ReportLookupParams): string {
  return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (match, name: string) => {
    const value = params[name];

    return value === undefined ? match : String(value);
  });
}

export function hasReportCatalogKey(key: string): boolean {
  return resolveCatalogKey(REPORT_CATALOGS.en, key) !== undefined;
}

export function createCatalogLookup(locale: ReportLocale): ReportLookup {
  const plurals = new Intl.PluralRules(PLURAL_TAGS[locale]);
  const find = (key: string) => resolveCatalogKey(REPORT_CATALOGS[locale], key) ?? resolveCatalogKey(REPORT_CATALOGS.en, key);

  return (key, fallback, params = {}) => {
    const count = params.count;
    const plural = count === undefined ? undefined : find(`${key}_${plurals.select(Number(count))}`) ?? find(`${key}_other`);

    return interpolate(plural ?? find(key) ?? fallback, params);
  };
}
