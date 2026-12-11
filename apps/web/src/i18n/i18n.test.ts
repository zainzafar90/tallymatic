import { describe, expect, it, vi } from 'vitest';
import { ERP_NAV_MENUS, getQuickCreateColumns, SECTION_LABELS } from '../app/nav-items';
import { SETTINGS_COLUMNS } from '../app/settings-menu';
import { FALLBACK_SMART_SETTINGS } from '../features/settings/smart-settings.api';
import { formatLocaleDate, formatLocaleMoney, formatLocaleNumber, getCurrencyPrefix } from './format';
import { APP_LOCALES, i18n, LOCALE_META, LOCALE_STORAGE_KEY, nextLocaleInCycle, normalizeLocale, type AppLocale } from './index';
import { LOCALE_RESOURCES } from './locale-catalog';
import { readStoredLocale } from './locale-meta';

type Tree = { [key: string]: string | Tree };

function flatten(tree: Tree, prefix = ''): Map<string, string> {
  const out = new Map<string, string>();

  for (const [key, value] of Object.entries(tree)) {
    const path = prefix ? `${prefix}.${key}` : key;

    if (typeof value === 'string') {
      out.set(path, value);
    } else {
      flatten(value, path).forEach((v, k) => out.set(k, v));
    }
  }

  return out;
}

function placeholders(value: string): string[] {
  return [...value.matchAll(/\{\{\s*([\w.]+)\s*\}\}/g)].map((m) => m[1] ?? '').sort();
}

function catalog(locale: AppLocale): Map<string, string> {
  const out = new Map<string, string>();

  for (const [ns, tree] of Object.entries(LOCALE_RESOURCES[locale])) {
    flatten(tree as Tree).forEach((v, k) => out.set(`${ns}:${k}`, v));
  }

  return out;
}

const EN = catalog('en');

describe('i18n catalog parity', () => {
  it('loads identical namespace sets for every locale', () => {
    const enNs = Object.keys(LOCALE_RESOURCES.en).sort();

    for (const locale of APP_LOCALES) {
      expect(Object.keys(LOCALE_RESOURCES[locale]).sort()).toEqual(enNs);
    }
  });

  it.each(['roman'] as const)('%s has exact deep key parity with en', (locale) => {
    const other = catalog(locale);

    expect([...other.keys()].filter((k) => !EN.has(k))).toEqual([]);
    expect([...EN.keys()].filter((k) => !other.has(k))).toEqual([]);
  });

  it.each(APP_LOCALES)('%s has no empty or whitespace-only values', (locale) => {
    const empty = [...catalog(locale)].filter(([, v]) => v.trim().length === 0).map(([k]) => k);

    expect(empty).toEqual([]);
  });

  it.each(['roman'] as const)('%s keeps every {{placeholder}} identical to en', (locale) => {
    const other = catalog(locale);
    const mismatched = [...EN].filter(([k, v]) => placeholders(v).join() !== placeholders(other.get(k) ?? '').join());

    expect(mismatched.map(([k]) => k)).toEqual([]);
  });
});

describe('Customer & Supplier Ledger naming', () => {
  it('never uses Khata in English copy', () => {
    const keys = [...EN].filter(([, v]) => /khata/i.test(v)).map(([k]) => k);

    expect(keys).toEqual([]);
  });

  it('labels Ledger, Customers, Suppliers, and page titles per locale', () => {
    const expected: Record<AppLocale, { menu: string; customer: string; supplier: string }> = {
      en: { menu: 'Ledger', customer: 'Customer Ledger', supplier: 'Supplier Ledger' },
      roman: { menu: 'Khata', customer: 'Customer Ledger (Khata)', supplier: 'Supplier Ledger (Khata)' },
    };

    for (const locale of APP_LOCALES) {
      const code = LOCALE_META[locale].i18nCode;
      const t = i18n.getFixedT(code, 'nav');

      expect(t('menus.khata')).toBe(expected[locale].menu);
      expect(t('groups.khata')).toBe(expected[locale].menu);
      expect(t('mobile.khata')).toBe(expected[locale].menu);
      expect(t('items.khata')).toBe('Customers');
      expect(t('items.purchase-suppliers')).toBe('Suppliers');
      expect(t('sections.khata')).toBe(expected[locale].customer);
      expect(t('sections.purchase-suppliers')).toBe(expected[locale].supplier);
      expect(i18n.getFixedT(code, 'ledger')('title')).toBe(expected[locale].customer);
      expect(i18n.getFixedT(code, 'purchases')('suppliers.title')).toBe(expected[locale].supplier);
    }
  });
});

describe('navigation keys resolve in every locale', () => {
  const navKeys = [
    ...ERP_NAV_MENUS.flatMap((m) => [m.labelKey, ...(m.children ?? []).map((c) => c.labelKey)]),
    ...Object.values(SECTION_LABELS).flatMap((s) => [s.groupKey, s.titleKey]),
    ...getQuickCreateColumns(FALLBACK_SMART_SETTINGS.modules).flatMap((c) => [c.headingKey, ...c.items.map((i) => i.labelKey)]),
    ...SETTINGS_COLUMNS.flatMap((c) => [c.headingKey, ...c.items.map((i) => i.labelKey)]),
  ];

  it.each(APP_LOCALES)('%s resolves every nav, section, quick-create, and settings key', (locale) => {
    const nav = LOCALE_RESOURCES[locale].nav as Tree;
    const flat = flatten(nav);

    expect(navKeys.length).toBeGreaterThan(80);
    expect(navKeys.filter((key) => !flat.get(key))).toEqual([]);
  });
});

describe('locale behaviour and formatting', () => {
  it('cycles en -> roman -> en and offers no RTL locale', () => {
    expect(APP_LOCALES).toEqual(['en', 'roman']);
    expect(nextLocaleInCycle('en')).toBe('roman');
    expect(nextLocaleInCycle('roman')).toBe('en');
  });

  it('resolves a stored ur locale to roman', () => {
    expect(normalizeLocale('ur')).toBe('roman');
    expect(normalizeLocale('en')).toBe('en');
    expect(normalizeLocale('bogus')).toBe('en');
    expect(normalizeLocale(null)).toBe('en');
  });

  it('reads and loads a stored ur locale as roman', () => {
    const store = new Map([[LOCALE_STORAGE_KEY, 'ur']]);

    vi.stubGlobal('window', { localStorage: { getItem: (k: string) => store.get(k) ?? null } });
    expect(readStoredLocale()).toBe('roman');
    vi.unstubAllGlobals();
  });

  it('uses localized PKR prefixes and keeps foreign codes', () => {
    expect(getCurrencyPrefix('en')).toBe('PKR');
    expect(getCurrencyPrefix('roman')).toBe('Rs.');
    expect(getCurrencyPrefix('roman', 'USD')).toBe('USD');
    expect(formatLocaleMoney(1250.5, 'en')).toBe('PKR 1,250.50');
    expect(formatLocaleMoney(-1250.5, 'roman')).toBe('Rs. -1,250.50');
  });

  it('keeps Western digits for numbers and dates in every locale', () => {
    for (const locale of APP_LOCALES) {
      expect(formatLocaleNumber(1234567.891, locale)).toMatch(/^1,234,567\.89$/);
      expect(formatLocaleDate('2026-12-08', locale)).toMatch(/2026/);
      expect(formatLocaleDate('2026-12-08', locale)).toMatch(/\b8\b/);
    }

    expect(formatLocaleDate(null, 'en')).toBe('—');
  });

});
