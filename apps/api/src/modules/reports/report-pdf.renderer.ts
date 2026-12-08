import { buildReportExportLabels, type ReportLocale } from '@tallymatic/shared';
import { renderFastTabularPdfBuffer } from '../pdf/fast-tabular-pdf.helper.js';
import { renderUnicodeTabularPdfBuffer } from '../pdf/unicode-tabular-pdf.helper.js';
import type { ReportExecutionResult } from './report-types.js';

export function renderReportPdfBuffer(report: ReportExecutionResult, locale: ReportLocale = 'en'): Promise<Buffer> {
  if (locale === 'en') {
    return renderFastTabularPdfBuffer(report);
  }

  const labels = buildReportExportLabels(report, locale, new Date().toISOString().slice(0, 10));

  return renderUnicodeTabularPdfBuffer({ ...labels, title: report.title, columns: report.columns, rows: report.rows, rtl: locale === 'ur' });
}
