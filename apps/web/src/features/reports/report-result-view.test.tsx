import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { changeAppLocale } from '../../i18n';
import { ReportResultView } from './report-result-view';
import type { ReportRunResult } from './reports.types';

const result: ReportRunResult = {
  engineId: 'financial_statements',
  title: 'Trial Balance (accrual)',
  presetName: 'Trial Balance',
  basis: 'accrual',
  generatedAt: 'x',
  emptyReason: 'ok',
  columns: [{ key: 'account', label: 'Account', type: 'string' }, { key: 'balance', label: 'Balance', type: 'number' }],
  rows: [{ account: 'Cash', balance: -1250.5 }],
  totals: { totalDebit: -1250.5, balanced: 'Unbalanced' },
};

describe('ReportResultView number isolation (roman)', () => {
  beforeAll(async () => {
    await changeAppLocale('roman');
  });

  afterAll(async () => {
    await changeAppLocale('en');
  });

  it('isolates negative cells and totals as LTR runs', () => {
    const html = renderToStaticMarkup(<ReportResultView result={result} />);

    expect(html).toContain('<bdi dir="ltr">-1250.5</bdi>');
    expect(html.match(/<bdi dir="ltr">-1250.5<\/bdi>/g)).toHaveLength(2);
    expect(html).toContain('Unbalanced');
    expect(html).not.toContain('<bdi dir="ltr">Unbalanced</bdi>');
  });
});
