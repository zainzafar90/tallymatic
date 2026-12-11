import PDFDocument from 'pdfkit';
import type { organizations } from '@tezaccount/db';
import type { DisplayDateFormat } from '@tezaccount/shared';

export type PdfDoc = PDFKit.PDFDocument;

export interface OrgLetterhead {
  name: string;
  legalName: string;
  ntn: string;
  stn: string;
  phone: string;
  email: string;
  address: string;
  currency: string;
  fiscalMode: string;
  fbrPosId: string;
  dateFormat?: DisplayDateFormat;
}

export interface TableCol {
  label: string;
  width: number;
  align?: 'left' | 'right' | 'center';
}

export const A4_MARGIN = 36;
export const A4_CONTENT_W = 595.28 - A4_MARGIN * 2;
export const THERMAL_80MM_W = 226.77;
const MAX_PDF_BYTES = 20 * 1024 * 1024;
const MAX_THERMAL_H = 14000;
const MONEY_FMT = new Intl.NumberFormat('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const PLAIN_ASCII_RE = /^[\x20-\x7E]*$/;

export function mapOrgLetterhead(org: typeof organizations.$inferSelect | undefined, dateFormat?: DisplayDateFormat): OrgLetterhead {
  return {
    name: org?.name ?? 'TezAccount', legalName: org?.legalName ?? '', ntn: org?.ntn ?? '', stn: org?.stn ?? '',
    phone: org?.phone ?? '', email: org?.email ?? '', address: org?.address ?? '',
    currency: org?.baseCurrency ?? 'PKR', fiscalMode: org?.fiscalMode ?? 'off', fbrPosId: org?.fbrPosId ?? '',
    ...(dateFormat ? { dateFormat } : {}),
  };
}

export function taxLabel(org: Pick<OrgLetterhead, 'ntn' | 'stn'>, registeredLabel: string): string {
  return org.ntn || org.stn ? registeredLabel : 'Tax';
}

export function safeText(raw: string | number | null | undefined, fallback = ''): string {
  if (raw === null || raw === undefined) {
    return fallback;
  }

  const str = String(raw);

  if (PLAIN_ASCII_RE.test(str)) {
    return str.trim() || fallback;
  }

  const cleaned = str
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[—–]/g, '-')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/·/g, '|')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '')
    .trim();

  return cleaned || fallback;
}

export function formatMoney(amount: number, currency = 'PKR'): string {
  const abs = MONEY_FMT.format(Math.abs(amount));
  const prefix = currency ? `${currency} ` : '';

  return amount < 0 ? `-${prefix}${abs}` : `${prefix}${abs}`;
}

export function sanitizeFilename(raw: string): string {
  return raw.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'document';
}

export function buildPdfHeaders(filenameBase: string, download: boolean): Record<string, string> {
  const clean = sanitizeFilename(filenameBase);
  const disposition = download ? 'attachment' : 'inline';

  return {
    'Content-Type': 'application/pdf',
    'Content-Disposition': `${disposition}; filename="${clean}.pdf"`,
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
  };
}

export function renderPdfBuffer(
  options: PDFKit.PDFDocumentOptions,
  draw: (doc: PdfDoc) => void | Promise<void>
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ compress: true, ...options });
    const chunks: Buffer[] = [];
    let totalBytes = 0;

    doc.on('data', (chunk: Buffer) => {
      totalBytes += chunk.length;

      if (totalBytes > MAX_PDF_BYTES) {
        doc.destroy(new Error('PDF document exceeded maximum safe size'));

        return;
      }

      chunks.push(chunk);
    });
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const drawThenEnd = async () => {
      await draw(doc);

      if (!doc.destroyed) {
        doc.end();
      }
    };

    drawThenEnd().catch(reject);
  });
}

export function measureThermalHeight(drawMeasure: (doc: PdfDoc) => number): number {
  const probe = new PDFDocument({ size: [THERMAL_80MM_W, MAX_THERMAL_H], margin: 0 });
  const needed = Math.ceil(drawMeasure(probe)) + 16;

  return Math.min(MAX_THERMAL_H, Math.max(180, needed));
}

export function drawThermalTwoCol(
  doc: PdfDoc,
  m: number,
  w: number,
  leftText: string,
  rightText: string,
  opts?: { bold?: boolean; leftFont?: string; rightFont?: string; size?: number }
): void {
  const size = opts?.size ?? 7.5;
  const leftW = w * 0.54;
  const rightW = w - leftW;
  const leftFont = opts?.leftFont ?? (opts?.bold ? 'Helvetica-Bold' : 'Helvetica');
  const rightFont = opts?.rightFont ?? (opts?.bold ? 'Courier-Bold' : 'Courier');
  const lt = safeText(leftText);
  const rt = safeText(rightText);

  doc.font(leftFont).fontSize(size);
  const lh = doc.heightOfString(lt, { width: leftW });

  doc.font(rightFont).fontSize(size);
  const rh = doc.heightOfString(rt, { width: rightW });
  const rowH = Math.max(lh, rh);

  if (doc.y + rowH > doc.page.height - 12) {
    doc.addPage({ size: [THERMAL_80MM_W, doc.page.height], margin: 0 });
    doc.y = 10;
  }

  const yNow = doc.y;

  doc.font(leftFont).fontSize(size).fillColor('#18181b').text(lt, m, yNow, { width: leftW });
  doc.font(rightFont).fontSize(size).fillColor('#09090b').text(rt, m + leftW, yNow, { width: rightW, align: 'right' });
  doc.y = yNow + rowH + 2;
}

export function renderThermalVoucher(
  org: OrgLetterhead,
  title: string,
  voucherNo: string,
  date: string,
  partyName: string,
  rows: Array<[string, string]>,
  footerNote: string
): Promise<Buffer> {
  const m = 10;
  const w = THERMAL_80MM_W - m * 2;
  const drawBody = (doc: PdfDoc): number => {
    const sep = () => {
      doc.moveTo(m, doc.y + 3).lineTo(m + w, doc.y + 3).dash(2, { space: 2 }).strokeColor('#71717a').stroke().undash();
      doc.y += 7;
    };

    doc.fillColor('#09090b').font('Helvetica-Bold').fontSize(10).text(safeText(org.name, 'TezAccount'), m, 10, { width: w, align: 'center' });

    if (org.phone) {
      doc.font('Helvetica').fontSize(7.5).fillColor('#52525b').text(safeText(org.phone), m, doc.y + 1, { width: w, align: 'center' });
    }

    sep();
    doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#09090b').text(safeText(title), m, doc.y, { width: w, align: 'center' });
    doc.font('Courier').fontSize(7.5).fillColor('#18181b').text(safeText(`Voucher: ${voucherNo} | Date: ${date}`), m, doc.y + 2, { width: w });
    doc.text(safeText(`Party: ${partyName}`), m, doc.y + 1, { width: w });
    sep();

    for (const [k, v] of rows) {
      drawThermalTwoCol(doc, m, w, k, v);
    }

    sep();
    doc.font('Helvetica').fontSize(7).fillColor('#52525b').text(safeText(footerNote), m, doc.y + 2, { width: w, align: 'center' });

    return doc.y;
  };

  const height = measureThermalHeight(drawBody);

  return renderPdfBuffer({ size: [THERMAL_80MM_W, height], margin: 0 }, (doc) => {
    drawBody(doc);
  });
}
