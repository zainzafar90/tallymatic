import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { formatLocaleDate, formatLocaleMoney } from './format';
import { applyDocumentLocale, APP_LOCALES, documentAttributes, i18n, LOCALE_META, type AppLocale } from './index';

describe('document locale attributes', () => {
  it('maps every locale to its dir and lang pair', () => {
    expect(documentAttributes('en')).toEqual({ dir: 'ltr', lang: 'en' });
    expect(documentAttributes('roman')).toEqual({ dir: 'ltr', lang: 'ur-Latn' });
    expect(Object.keys(LOCALE_META)).toEqual(['en', 'roman']);
  });

  it('applyDocumentLocale is a no-op without a DOM', () => {
    expect(typeof document).toBe('undefined');
    expect(() => applyDocumentLocale('roman')).not.toThrow();
  });

  it('has a document title in every locale without khata in English', () => {
    for (const locale of APP_LOCALES) {
      expect(i18n.getFixedT(LOCALE_META[locale].i18nCode, 'nav')('documentTitle').length).toBeGreaterThan(0);
    }

    expect(i18n.getFixedT('en', 'nav')('documentTitle')).not.toMatch(/khata/i);
    expect(readFileSync(new URL('../../index.html', import.meta.url), 'utf8')).not.toMatch(/khata/i);
  });
});

describe('plural translations', () => {
  const expected: Record<AppLocale, string[]> = {
    en: ['0 rows', '1 row', '2 rows'],
    roman: ['0 rows', '1 row', '2 rows'],
  };

  it.each(APP_LOCALES)('%s resolves reports:result.rows for counts 0, 1, 2', (locale) => {
    const t = i18n.getFixedT(LOCALE_META[locale].i18nCode, 'reports');

    expect([0, 1, 2].map((count) => t('result.rows', { count }))).toEqual(expected[locale]);
  });
});

describe('money and date safety', () => {
  it('keeps the sign after the prefix', () => {
    expect(formatLocaleMoney(-1250.5, 'roman')).toBe('Rs. -1,250.50');
    expect(formatLocaleMoney(-1250.5, 'en')).toBe('PKR -1,250.50');
  });

  it('rejects impossible calendar dates', () => {
    expect(formatLocaleDate('2026-02-31', 'en')).toBe('—');
    expect(formatLocaleDate('2026-02-28', 'en')).toMatch(/2026/);
  });
});
