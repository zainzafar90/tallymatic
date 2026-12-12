import type { TezAccountDb } from '@tezaccount/db';
import { buildReportExportLabels, reportPaperKey, resolveReportVariant, type ExportReportInput, type ReportLocale, type ReportPaper } from '@tezaccount/shared';
import { getOrgSmartSettings } from '../platform/smart-settings.service.js';
import { renderFastTabularPdfBuffer } from '../pdf/fast-tabular-pdf.helper.js';
import { renderUnicodeTabularPdfBuffer } from '../pdf/unicode-tabular-pdf.helper.js';
import type { ReportExecutionResult } from './report-types.js';

export async function resolveReportPaper(db: TezAccountDb, input: ExportReportInput & { organizationId: string }) {
  const key = reportPaperKey(resolveReportVariant(input.engineId, input.presetName));

  if (!key) {
    return undefined;
  }

  return input.paper ?? (await getOrgSmartSettings(db, input.organizationId)).preferences[key];
}

export function renderReportPdfBuffer(report: ReportExecutionResult, locale: ReportLocale = 'en', paper?: ReportPaper): Promise<Buffer> {
  if (locale === 'en') {
    return renderFastTabularPdfBuffer(report, paper);
  }

  const labels = buildReportExportLabels(report, locale, new Date().toISOString().slice(0, 10));

  return renderUnicodeTabularPdfBuffer({ ...labels, title: report.title, columns: report.columns, rows: report.rows, rtl: false }, paper);
}
