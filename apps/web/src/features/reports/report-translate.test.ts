import type { ParseKeys } from 'i18next';
import { describe, expect, it } from 'vitest';
import {
  createCatalogLookup,
  createReportTranslator,
  generatedValueField,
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

describe('report translator (ur)', () => {
  const rt = i18nTranslator('ur');

  it('translates title, columns, totals and categorical cells', () => {
    expect(rt.title(pnl)).toContain('نفع و نقصان');
    expect(rt.column(sectionCol)).toBe('حصہ');
    expect(rt.total('netProfit')).toBe('خالص منافع');
    expect(rt.cellFor(pnl)('section', { section: 'Income' })).toBe('آمدنی');
  });

  it('translates statuses, resolutions, roles and risk tiers', () => {
    const cell = rt.cellFor(pnl);

    expect(cell('status', { status: 'paid' })).toBe('ادا شدہ');
    expect(cell('status', { status: 'reversed' })).toBe('الٹا گیا');
    expect(cell('resolution', { resolution: 'supplier_credit' })).toBe('سپلائر کریڈٹ');
    expect(cell('role', { role: 'Customer' })).toBe('کسٹمر');
    expect(cell('risk', { risk: 'critical_7d' })).toBe('نازک (7 دن)');
    expect(cell('filerStatus', { filerStatus: 'Non-Filer' })).toBe('نان فائلر');
  });

  it('translates the synthetic CY-PNL row only on the Balance Sheet', () => {
    const row = { code: 'CY-PNL', account: 'Current Period Net Profit / (Loss)' };

    expect(rt.cellFor(balanceSheet)('account', row)).toBe('موجودہ مدت کا خالص منافع / (نقصان)');
    expect(rt.cellFor(pnl)('account', row)).toBe(row.account);
  });

  it('keeps user-entered values and falls back on unknown columns', () => {
    const cell = rt.cellFor(pnl);

    expect(cell('account', { account: 'Income' })).toBe('Income');
    expect(cell('customer', { customer: 'Cash' })).toBe('Cash');
    expect(cell('party', { party: 'by_value' })).toBe('by_value');
    expect(cell('status', { status: 'custom_state' })).toBe('custom_state');
    expect(rt.column(mysteryCol)).toBe('Mystery Column');
  });

  it('translates audit entities and the system actor but not actor ids', () => {
    const audit = { ...pnl, engineId: 'governance_audit', presetName: 'Log List Report' };
    const cell = rt.cellFor(audit);

    expect(cell('entityType', { entityType: 'sales_invoice' })).toBe('سیلز انوائس');
    expect(cell('entityType', { entityType: 'supplier_opening_balances' })).toBe('سپلائر ابتدائی بیلنس');
    expect(cell('actor', { actor: 'system' })).toBe('سسٹم');
    expect(cell('actor', { actor: '6f1c2b52-0000-4000-8000-000000000001' })).toBe('6f1c2b52-0000-4000-8000-000000000001');
    expect(cell('entityType', { entityType: 'toString' })).toBe('toString');
  });

  it('translates generated fallbacks only when tagged, never real names', () => {
    const cell = rt.cellFor(pnl);
    const supplierCode = generatedValueField('supplier');

    expect(cell('supplier', { supplier: 'Direct', [supplierCode]: 'direct_claim' })).toBe('براہ راست');
    expect(cell('supplier', { supplier: 'Direct', [supplierCode]: null })).toBe('Direct');
    expect(cell('supplier', { supplier: 'Direct' })).toBe('Direct');
    expect(cell('fromDivision', { fromDivision: 'Shop Cashbox', [generatedValueField('fromDivision')]: 'shop_cashbox' })).toBe('دکان کا کیش باکس');
    expect(cell('toDivision', { toDivision: 'Shop Cashbox' })).toBe('Shop Cashbox');
  });

  it('translates landed-cost allocation methods only in that variant', () => {
    const landed = { ...pnl, engineId: 'landed_cost_lc', presetName: 'Landed Cost Detail' };

    expect(rt.cellFor(landed)('party', { party: 'by_qty' })).toBe('مقدار کے حساب سے');
  });

  it('prefers hintCode and falls back to server hint', () => {
    expect(rt.hint({ ...pnl, hintCode: 'projects_setup', nextStepHint: 'en' })).toContain('پروجیکٹ');
    expect(rt.hint({ ...pnl, nextStepHint: 'en' })).toBe('en');
  });
});

describe.each(['en', 'roman', 'ur'] as const)('report translator parity (%s)', (locale) => {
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
