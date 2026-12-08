import { createCatalogLookup, type ReportLocale } from './report-catalogs.js';

export interface ReportExportLabels {
  subtitle: string;
  summary: string;
  emptyText: string;
  pageLabel: (page: number) => string;
}

export interface ReportExportSource {
  presetName: string;
  rows: readonly unknown[];
  totals: Record<string, string | number>;
}

export function buildReportExportLabels(report: ReportExportSource, locale: ReportLocale, generatedOn: string): ReportExportLabels {
  const lookup = createCatalogLookup(locale);
  const count = report.rows.length;

  return {
    subtitle: [report.presetName, lookup('result.rows', `${count} rows`, { count }), lookup('export.generated', generatedOn, { date: generatedOn })].join(' | '),
    summary: Object.entries(report.totals).map(([label, value]) => `${label}: ${value}`).join('   |   '),
    emptyText: lookup('result.noRecords', 'No records in selected period.'),
    pageLabel: (page) => lookup('export.page', `Page ${page}`, { page }),
  };
}
