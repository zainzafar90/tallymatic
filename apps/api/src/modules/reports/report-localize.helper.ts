import { createCatalogLookup, createReportTranslator, type ReportLocale } from '@tezaccount/shared';
import type { ReportExecutionResult } from './report-types.js';

export function localizeReport(report: ReportExecutionResult, locale: ReportLocale): ReportExecutionResult {
  if (locale === 'en') {
    return report;
  }

  const rt = createReportTranslator(createCatalogLookup(locale));
  const cell = rt.cellFor(report);

  return {
    ...report,
    title: rt.title(report),
    presetName: rt.preset(report),
    nextStepHint: rt.hint(report),
    columns: report.columns.map((column) => ({ ...column, label: rt.column(column) })),
    rows: report.rows.map((row) => Object.fromEntries(Object.keys(row).map((key) => [key, cell(key, row)]))),
    totals: Object.fromEntries(Object.entries(report.totals).map(([key, value]) => [rt.total(key), rt.totalValue(key, value)])),
  };
}
