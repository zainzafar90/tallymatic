import { renderFastTabularPdfBuffer } from '../pdf/fast-tabular-pdf.helper.js';
import type { ReportExecutionResult } from './report-types.js';

export function renderReportPdfBuffer(report: ReportExecutionResult): Promise<Buffer> {
  return renderFastTabularPdfBuffer(report);
}
