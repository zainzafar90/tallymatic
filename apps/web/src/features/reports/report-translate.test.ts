import type { ParseKeys } from 'i18next';
import { describe, expect, it } from 'vitest';
import {
  createCatalogLookup,
  createReportTranslator,
  hasReportCatalogKey,
  reportValueCatalogKeys,
  slugifyColumnLabel,
  type ReportLocale,
} from '@tallymatic/shared';
import { i18n } from '../../i18n';
import type { ReportRunResult } from './reports.types';

type ReportsKey = ParseKeys<'reports'>;

const MEASURE_TWO_LABELS = ['Collected', 'Tax Total', 'Credits'];

function i18nTranslator(locale: ReportLocale) {
  const t = i18n.getFixedT(locale === 'roman' ? 'ur-Latn' : locale, 'reports');

  return createReportTranslator((key, defaultValue, params) => t(key as ReportsKey, { defaultValue, ...params }));
}

const sectionCol = { key: 'section', label: 'Section', type: 'string' } as const;
const mysteryCol = { key: 'mystery', label: 'Mystery Column', type: 'string' } as const;

const pnl: ReportRunResult = {
  engineId: 'financial_statements',
  title: 'Profit & Loss (accrual)',
  presetName: 'Profit & Loss Account',
  basis: 'accrual',
  generatedAt: 'x',
  emptyReason: 'ok',
  columns: [sectionCol, { key: 'account', label: 'Account', type: 'string' }, mysteryCol],
  rows: [{ section: 'Income', account: 'Income', mystery: 'x' }],
  totals: { netProfit: 5 },
};

const balanceSheet: ReportRunResult = { ...pnl, title: 'Balance Sheet (accrual)', presetName: 'Balance Sheet' };

describe.each(['en', 'roman'] as const)('report translator parity (%s)', (locale) => {
  const viaI18n = i18nTranslator(locale);
  const viaCatalog = createReportTranslator(createCatalogLookup(locale));

  it('has a catalog entry for every dataset-dependent pivot measure', () => {
    for (const label of MEASURE_TWO_LABELS) {
      const key = `columns.${slugifyColumnLabel(label)}`;

      expect(i18n.exists(`reports:${key}`, { lng: 'en' }), key).toBe(true);
      expect(viaCatalog.column({ key: 'measureTwo', label })).not.toBe('');
    }
  });

  it('has a catalog entry for every built-in report value', () => {
    const missing = reportValueCatalogKeys().filter((key) => !hasReportCatalogKey(`values.${key}`));

    expect(missing).toEqual([]);
  });

  it('matches the server catalog lookup used by exports', () => {
    const cell = (rt: typeof viaI18n) => rt.cellFor(balanceSheet)('status', { status: 'pending_approval' });

    expect(viaCatalog.title(pnl)).toBe(viaI18n.title(pnl));
    expect(viaCatalog.column({ key: 'measureTwo', label: 'Tax Total' })).toBe(viaI18n.column({ key: 'measureTwo', label: 'Tax Total' }));
    expect(cell(viaCatalog)).toBe(cell(viaI18n));
  });
});
