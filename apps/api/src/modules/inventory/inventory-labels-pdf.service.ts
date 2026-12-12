import { eq } from 'drizzle-orm';
import { organizations, orgSmartSettings, withTenantTx, type TezAccountDb } from '@tezaccount/db';
import { barcodeLayout, barcodeTemplateSchema, formatMinor, type BarcodeTemplate } from '@tezaccount/shared';
import { DomainError, NotFoundError } from '../../infra/errors.js';
import { encodeCode128B } from '../pdf/code128.helper.js';
import { renderPdfBuffer, safeText, type PdfDoc } from '../pdf/pdf-core.helper.js';
import { listLabelLots } from './inventory-labels.query.js';

function drawCode128Barcode(doc: PDFKit.PDFDocument, rawCode: string, x: number, y: number, width: number, height: number): string {
  const encoded = encodeCode128B(rawCode);
  const moduleW = width / encoded.totalModules;
  let cursor = x + encoded.quietZone * moduleW;

  doc.fillColor('#09090b');

  for (let i = 0; i < encoded.modules.length; i += 1) {
    const w = (encoded.modules[i] ?? 0) * moduleW;

    if (i % 2 === 0 && w > 0) {
      doc.rect(cursor, y, w, height).fill();
    }

    cursor += w;
  }

  return encoded.text;
}

const mm = 72 / 25.4;
const standard = {
  size: 'A4', perPage: 18, columns: 3, left: 28, top: 44, padding: 8,
  width: (595.28 - 76) / 3, height: 104, pitchX: (595.28 - 76) / 3 + 10, pitchY: 114,
  showBarcode: true, showText: true,
};

function layoutFor(template: BarcodeTemplate) {
  const layout = barcodeLayout(template);

  if (!layout) {
    throw new DomainError('Invalid barcode layout');
  }

  const size: [number, number] = [layout.pageWidth * mm, layout.pageHeight * mm];

  return {
    size, perPage: layout.perPage, columns: template.columns, left: template.left * mm, top: template.top * mm,
    padding: template.padding * mm, width: template.width * mm, height: template.height * mm,
    pitchX: template.pitchX * mm, pitchY: template.pitchY * mm, showBarcode: template.showBarcode, showText: template.showText,
  };
}

type Label = Awaited<ReturnType<typeof listLabelLots>>['labels'][number];
type Layout = typeof standard | ReturnType<typeof layoutFor>;

function drawLabel(doc: PdfDoc, label: Label, currency: string, sheet: Layout, position: number) {
  const left = sheet.left + (position % sheet.columns) * sheet.pitchX;
  const top = sheet.top + Math.floor(position / sheet.columns) * sheet.pitchY;
  const x = left + sheet.padding;
  const y = top + sheet.padding;
  const width = sheet.width - 2 * sheet.padding;
  const height = sheet.height - 2 * sheet.padding;
  const price = formatMinor(BigInt(label.salePriceMinor), currency);
  const raw = label.barcode.trim() || label.productCode;
  const reserved = sheet.showText ? 16 : 0;
  const barHeight = sheet === standard ? 26 : Math.min(60, height - 42 - reserved);

  if (sheet === standard) {
    doc.roundedRect(left, top, sheet.width, sheet.height, 6).lineWidth(0.75).strokeColor('#d4d4d8').stroke();
  }

  doc.font('Courier-Bold').fontSize(8.5);

  const priceWidth = Math.min(width * 0.7, Math.max(width * 0.48, doc.widthOfString(price)));
  const size = Math.min(8.5, priceWidth / doc.widthOfString(price) * 8.5);

  doc.fillColor('#059669').fontSize(size).text(price, x + width - priceWidth, y, { width: priceWidth, align: 'right', lineBreak: false });
  doc.fillColor('#09090b').font('Helvetica-Bold').fontSize(8.5).text(safeText(label.productCode), x, y,
    { width: width - priceWidth - 2, height: 12, ellipsis: true });
  doc.fillColor('#18181b').font('Helvetica').fontSize(8).text(safeText(label.productName), x, y + 14,
    { width, height: 11, ellipsis: true });
  doc.fillColor('#52525b').font('Helvetica').fontSize(7).text(safeText(`Batch: ${label.lotCode} | ${label.warehouseName}`), x, y + 27,
    { width, height: 10, ellipsis: true });

  const text = sheet.showBarcode ? drawCode128Barcode(doc, raw, x, y + 42, width, barHeight) : raw;

  if (sheet.showText) {
    const textY = sheet.showBarcode ? y + 46 + barHeight : y + 42;

    doc.fillColor('#18181b').font('Courier').fontSize(6.8).text(safeText(text), x, textY,
      { width, height: 10, align: 'center', ellipsis: true });
  }
}

export async function renderShelfLabelsPdf(db: TezAccountDb, organizationId: string, templateId?: string): Promise<Buffer> {
  const [org] = await withTenantTx(db, organizationId, tx => tx.select({
    name: organizations.name, currency: organizations.baseCurrency, preferences: orgSmartSettings.preferencesJson,
  }).from(organizations).leftJoin(orgSmartSettings, eq(orgSmartSettings.organizationId, organizations.id))
    .where(eq(organizations.id, organizationId)).limit(1));

  if (!org) {
    throw new NotFoundError('Organization not found');
  }

  const selected = org.preferences?.barcodeTemplates?.find(t => t.id === templateId);

  if (templateId && !selected) {
    throw new NotFoundError('Barcode template not found');
  }

  const validated = selected && barcodeTemplateSchema.safeParse(selected);

  if (validated && !validated.success) {
    throw new DomainError('Invalid barcode template');
  }

  const sheet = validated ? layoutFor(validated.data) : standard;
  const { labels } = await listLabelLots(db, organizationId);
  const totalPages = Math.max(1, Math.ceil(labels.length / sheet.perPage));
  const options = { size: sheet.size, margin: 0 };

  return renderPdfBuffer(options, doc => {
    function header(pageNo: number) {
      if (selected) {
        return;
      }

      doc.fillColor('#09090b').font('Helvetica-Bold').fontSize(11).text(
        safeText(`${org?.name} - Printable Shelf & Barcode Labels (${labels.length})`), 28, 20, { width: 420 }
      );
      doc.fillColor('#71717a').font('Helvetica').fontSize(8.5).text(
        `Page ${pageNo} of ${totalPages}`, 448, 22, { width: 119.28, align: 'right' }
      );
    }

    header(1);

    if (labels.length === 0) {
      doc.fillColor('#71717a').font('Helvetica').fontSize(9).text('No active stock batches found to print labels.', 10, 42, {
        width: doc.page.width - 20,
      });

      return;
    }

    labels.forEach((label, idx) => {
      if (idx > 0 && idx % sheet.perPage === 0) {
        doc.addPage(options);
        header(Math.floor(idx / sheet.perPage) + 1);
      }

      drawLabel(doc, label, org.currency, sheet, idx % sheet.perPage);
    });
  });
}
