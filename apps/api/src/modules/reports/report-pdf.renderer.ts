import { renderPdfBuffer, safeText, type PdfDoc } from '../pdf/pdf-core.helper.js';
import type { ReportExecutionResult } from './report-types.js';

export function renderReportPdfBuffer(report: ReportExecutionResult): Promise<Buffer> {
  const isWide = report.columns.length > 6;
  const pageW = isWide ? 841.89 : 595.28;
  const pageH = isWide ? 595.28 : 841.89;
  const margin = 32;
  const contentW = pageW - margin * 2;
  const cols = report.columns.slice(0, 12);
  const colW = cols.length > 0 ? contentW / cols.length : contentW;

  function drawHeader(doc: PdfDoc, y: number): number {
    doc.rect(margin, y, contentW, 20).fill('#f4f4f5');
    doc.fillColor('#27272a').font('Helvetica-Bold').fontSize(7.5);

    cols.forEach((col, i) => {
      doc.text(safeText(col.label, col.key), margin + i * colW + 4, y + 6, {
        width: colW - 8,
        align: col.type === 'number' ? 'right' : 'left',
        ellipsis: true,
        lineBreak: false,
      });
    });

    return y + 22;
  }

  return renderPdfBuffer(
    { size: [pageW, pageH], margin: 0 },
    (doc) => {
      doc.fillColor('#09090b').font('Helvetica-Bold').fontSize(13).text(safeText(report.title, 'Report'), margin, 28, { width: contentW });
      doc.fillColor('#52525b').font('Helvetica').fontSize(8.5).text(
        safeText(`${report.presetName} | ${report.rows.length} row(s) | Generated ${new Date().toISOString().slice(0, 10)}`),
        margin,
        46,
        { width: contentW }
      );

      let y = 66;
      const totalPairs = Object.entries(report.totals);

      if (totalPairs.length > 0) {
        const summary = totalPairs.map(([k, v]) => `${k}: ${String(v)}`).join('   |   ');

        doc.rect(margin, y, contentW, 18).fill('#ecfdf5');
        doc.fillColor('#065f46').font('Helvetica-Bold').fontSize(8).text(safeText(summary), margin + 6, y + 5, { width: contentW - 12 });
        y += 24;
      }

      y = drawHeader(doc, y);

      if (report.rows.length === 0) {
        doc.fillColor('#71717a').font('Helvetica').fontSize(9).text('No records in selected period.', margin, y + 10);

        return;
      }

      let pageNo = 1;
      const drawFooter = () => {
        doc.fillColor('#71717a').font('Helvetica').fontSize(7.5).text(
          `Page ${pageNo}`,
          margin,
          pageH - 22,
          { width: contentW, align: 'right', lineBreak: false }
        );
      };

      report.rows.forEach((row, rIdx) => {
        if (y > pageH - 42) {
          drawFooter();
          doc.addPage({ size: [pageW, pageH], margin: 0 });
          pageNo += 1;
          y = drawHeader(doc, 28);
        }

        if (rIdx % 2 === 1) {
          doc.rect(margin, y, contentW, 16).fill('#fafafa');
        }

        doc.fillColor('#18181b').font('Helvetica').fontSize(7.5);
        cols.forEach((col, i) => {
          const raw = row[col.key];
          const text = raw === null || raw === undefined ? '-' : String(raw);

          doc.text(safeText(text, '-'), margin + i * colW + 4, y + 4, {
            width: colW - 8,
            align: col.type === 'number' ? 'right' : 'left',
            ellipsis: true,
            lineBreak: false,
          });
        });

        y += 16;
      });

      drawFooter();
    }
  );
}
