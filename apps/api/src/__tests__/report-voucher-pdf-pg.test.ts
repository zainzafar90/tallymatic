import { describe, expect, it } from 'vitest';
import { reportPaperSchema } from '@tezaccount/shared';
import { renderReportPdfBuffer } from '../modules/reports/report-pdf.renderer.js';
import { localizeReport } from '../modules/reports/report-localize.helper.js';
import type { ReportExecutionResult } from '../modules/reports/report-types.js';
import { extractPdfText, inflatedPdfStreams } from './pdf-text.helper.js';
import { shop, today } from './workflow-shop.fixture.js';

describe.skipIf(!process.env.RUN_PG_TESTS)('Wide statement PDFs', () => {
  it('distinguishes consecutive invoice vouchers on every paper size in both languages', async () => {
    const { request, customerId, line } = await shop();
    const amounts = ['12345.67', '98765.43'];

    for (const unitPriceMajor of amounts) {
      const posted = await request('sales/invoices', {
        customerId, invoiceDate: today, lines: [{ ...line, unitPriceMajor }],
      });

      expect(posted.status, await posted.clone().text()).toBe(201);
    }

    const payload = { engineId: 'party_statements', presetName: 'Combined Account Statement (Invoice Detail)', partyId: customerId };
    const result = await request('reports/run', payload);
    const { report } = await result.json() as { report: ReportExecutionResult };
    const vouchers = report.rows.map(row => String(row.number));

    expect(report.columns).toHaveLength(17);
    expect(vouchers).toEqual([expect.stringMatching(/^SI-MAIN-\d{4}-0001$/), expect.stringMatching(/^SI-MAIN-\d{4}-0002$/)]);

    for (const locale of ['en', 'roman'] as const) {
      const response = await request('reports/export', { ...payload, format: 'pdf', locale });

      expect(response.status).toBe(200);
      const automatic = Buffer.from(await response.arrayBuffer());

      for (const paper of reportPaperSchema.options) {
        const pdf = paper === 'auto' ? automatic : await renderReportPdfBuffer(localizeReport(report, locale), locale, paper);
        const text = locale === 'en' ? inflatedPdfStreams(pdf).join('') : extractPdfText(pdf);

        for (const voucher of vouchers) {
          expect(text.split(voucher).length - 1, locale + ' ' + paper).toBe(2);
        }

        for (const amount of amounts) {
          expect(text, locale + ' ' + paper).toContain(amount);
        }
      }
    }
  });
});
