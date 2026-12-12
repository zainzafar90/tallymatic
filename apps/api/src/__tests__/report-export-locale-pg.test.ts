import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { createDb } from '@tezaccount/db';
import { createCatalogLookup } from '@tezaccount/shared';
import { extractPdfText } from './pdf-text.helper.js';
import { createApp } from '../app.js';
import { verifyZipEntries } from '../modules/reports/zip-store.js';
import { localizeReport } from '../modules/reports/report-localize.helper.js';
import { renderReportPdfBuffer } from '../modules/reports/report-pdf.renderer.js';
import type { ReportExecutionResult } from '../modules/reports/report-types.js';
import { ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';
import { ensureDemoShopSeeded } from '../modules/tenant/seed-demo-shop.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tezaccount_admin@127.0.0.1:5435/tezaccount';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tezaccount_app:tezaccount_app_dev@127.0.0.1:5435/tezaccount';
const RM = createCatalogLookup('roman');
const BOM = String.fromCharCode(0xfeff);

const balanceSheet: ReportExecutionResult = {
  engineId: 'financial_statements',
  title: 'Balance Sheet (accrual)',
  presetName: 'Balance Sheet',
  basis: 'accrual',
  generatedAt: 'x',
  emptyReason: 'ok',
  columns: [
    { key: 'group', label: 'Group', type: 'string' },
    { key: 'code', label: 'Code', type: 'string' },
    { key: 'account', label: 'Account', type: 'string' },
    { key: 'balance', label: 'Balance', type: 'number' },
  ],
  rows: [
    { group: 'ASSET', code: '1000', account: 'Cash', balance: -1250.5 },
    { group: 'EQUITY', code: 'CY-PNL', account: 'Current Period Net Profit / (Loss)', balance: 300 },
  ],
  totals: { balanced: 'Yes' },
};

function pdfStreams(buf: Buffer): string {
  return [...buf.toString('latin1').matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)]
    .map((m) => {
      try {
        return inflateSync(Buffer.from(m[1] ?? '', 'latin1')).toString('latin1');
      } catch {
        return '';
      }
    })
    .join('\n');
}

describe('Report export localization (unit)', () => {
  it('returns the English report untouched', () => {
    expect(localizeReport(balanceSheet, 'en')).toBe(balanceSheet);
  });

  it('localizes headings, built-in values and the CY-PNL row but not user names', () => {
    const ur = localizeReport(balanceSheet, 'roman');

    expect(ur.title).toBe(RM('titles.balance_sheet', '', { basis: RM('runner.accrual', '') }));
    expect(ur.columns.map((c) => c.label)).toContain(RM('columns.account', ''));
    expect(ur.rows[0]).toMatchObject({ group: RM('values.asset', ''), account: 'Cash', balance: -1250.5 });
    expect(ur.rows[1]?.account).toBe(RM('values.current_period_net_profit', ''));
    expect(ur.totals).toEqual({ [RM('totals.balanced', '')]: RM('values.yes', '') });
  });

  it('prints every column and complete amounts on wide English and Roman Urdu reports', async () => {
    const columns = Array.from({ length: 15 }, (_, i) => ({ key: 'm' + i, label: 'Measure ' + i, type: 'number' as const }));
    const wide = { ...balanceSheet, columns, rows: [{ m14: -123456789012345.67 }] };
    const last = String(wide.rows[0]?.m14);
    const en = pdfStreams(await renderReportPdfBuffer(wide));
    const roman = extractPdfText(await renderReportPdfBuffer(wide, 'roman'));

    expect(en).toContain('Measure 14');
    expect(roman).toContain('Measure 14');
    expect(en).toContain(last);
    expect(roman).toContain(last);
  });

  it('renders Roman Urdu PDFs', async () => {
    const pdf = await renderReportPdfBuffer(localizeReport(balanceSheet, 'roman'), 'roman');

    expect(pdf.toString('latin1').startsWith('%PDF-')).toBe(true);
    expect(pdf.length).toBeGreaterThan(1000);
  });

  it('keeps the English fast PDF writer for en and default callers', async () => {
    const pdf = await renderReportPdfBuffer(balanceSheet);

    expect(pdf.toString('latin1').startsWith('%PDF-1.4')).toBe(true);
    expect(pdfStreams(pdf)).toContain('(Balance Sheet \\(accrual\\)) Tj');
  });
});

describe.skipIf(!process.env.RUN_PG_TESTS)('Report export localization (PostgreSQL)', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('exports CSV, XLSX and PDF in en and roman, with legacy ur resolving to roman', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const { orgId } = await ensureDemoShopSeeded(adminDb, appDb, `i18n-exp-${suffix}`);
    const ownerId = await ensureOrgOwnerUser(adminDb, orgId, `i18n-exp-${suffix}@tezaccount.pk`);
    const app = createApp({
      db: appDb,
      adminDb,
      resolveSession: async () => ({ organizationId: orgId, actorId: ownerId, actorRole: 'owner', canOverrideWarranty: true, isOrgAdmin: true }),
    });
    const exportFile = async (body: Record<string, unknown>) => {
      const res = await app.request('/api/reports/export', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ engineId: 'financial_statements', presetName: 'Trial Balance', basis: 'accrual', ...body }),
      });

      return { status: res.status, body: Buffer.from(await res.arrayBuffer()) };
    };

    const legacyCsv = await exportFile({ format: 'csv' });
    const enCsv = await exportFile({ format: 'csv', locale: 'en' });

    expect(legacyCsv.status).toBe(200);
    expect(enCsv.body.equals(legacyCsv.body)).toBe(true);
    expect(legacyCsv.body.toString('utf8').startsWith('Code,Account,Category')).toBe(true);

    const urCsv = (await exportFile({ format: 'csv', locale: 'ur' })).body.toString('utf8');
    const romanCsv = (await exportFile({ format: 'csv', locale: 'roman' })).body.toString('utf8');

    expect(urCsv).toBe(romanCsv);

    expect(urCsv.startsWith(`${BOM}${RM('columns.code', '')},${RM('columns.account', '')},${RM('columns.category', '')}`)).toBe(true);
    expect(urCsv).toContain(RM('values.asset', ''));
    expect(romanCsv).toContain(createCatalogLookup('roman')('columns.category', ''));

    const urXlsx = await exportFile({ format: 'xlsx', locale: 'ur' });
    const sheetXml = Object.entries(verifyZipEntries(urXlsx.body)).map(([, xml]) => xml).join('');

    expect(urXlsx.status).toBe(200);
    expect(sheetXml).toContain(`<sheet name="${RM('presets.trial_balance', '')}"`);
    expect(sheetXml).toContain(`<t>${RM('columns.account', '')}</t>`);
    expect(sheetXml).toContain(RM('values.asset', ''));

    const enPdf = await exportFile({ format: 'pdf' });
    const urPdf = await exportFile({ format: 'pdf', locale: 'ur' });
    const romanPdf = await exportFile({ format: 'pdf', locale: 'roman' });

    expect(enPdf.body.toString('latin1').startsWith('%PDF-1.4')).toBe(true);
    expect(urPdf.status).toBe(200);
    expect(urPdf.body.toString('latin1').startsWith('%PDF-')).toBe(true);
    expect(urPdf.body.length).toBeGreaterThan(2000);
    expect(romanPdf.body.toString('latin1').startsWith('%PDF-')).toBe(true);

    expect((await exportFile({ format: 'csv', locale: 'fr' })).status).toBe(400);
  });
});
