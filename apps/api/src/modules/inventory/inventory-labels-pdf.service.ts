import { and, desc, eq, inArray } from 'drizzle-orm';
import {
  journalEntries,
  journalLines,
  organizations,
  products,
  withTenantTx,
  type TallymaticDb,
} from '@tallymatic/db';
import { minorToNumber } from '@tallymatic/shared';
import type { ActorRole } from '../../infra/tenant-context.js';
import { isCostHiddenForActorTx } from '../pdf/pdf-access.helper.js';
import { formatMoney, renderPdfBuffer, safeText } from '../pdf/pdf-core.helper.js';
import { getWarehousesAndUomsOverview } from './uom-labels.service.js';

export async function listStockAdjustments(
  db: TallymaticDb,
  organizationId: string,
  actor?: { actorId?: string; actorRole: ActorRole; hideCostAndMargin?: boolean }
) {
  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const [entries, prodRows, hideCostPolicy] = await Promise.all([
        tx
          .select()
          .from(journalEntries)
          .where(and(eq(journalEntries.organizationId, organizationId), inArray(journalEntries.voucherType, ['ADI', 'ADO'])))
          .orderBy(desc(journalEntries.entryDate), desc(journalEntries.createdAt))
          .limit(50),
        tx.select({ id: products.id, code: products.code, name: products.name }).from(products).where(eq(products.organizationId, organizationId)),
        actor ? isCostHiddenForActorTx(tx, organizationId, actor.actorId, actor.actorRole) : Promise.resolve(false),
      ]);
      const hideCost = Boolean(actor?.hideCostAndMargin || hideCostPolicy);
      const entryIds = entries.map((e) => e.id);
      const lines = entryIds.length > 0
        ? await tx.select().from(journalLines).where(inArray(journalLines.journalEntryId, entryIds))
        : [];
      const prodById = new Map(prodRows.map((p) => [p.id, p]));
      const byEntry = new Map<string, { valueMinor: bigint; productId: string | null }>();

      for (const line of lines) {
        const cur = byEntry.get(line.journalEntryId) ?? { valueMinor: 0n, productId: null };

        cur.valueMinor += line.debitBaseMinor;

        if (!cur.productId && line.productId) {
          cur.productId = line.productId;
        }

        byEntry.set(line.journalEntryId, cur);
      }

      return {
        hideCostAndMargin: hideCost,
        adjustments: entries.map((e) => {
          const agg = byEntry.get(e.id);
          const prod = agg?.productId ? prodById.get(agg.productId) : null;

          return {
            id: e.id,
            voucherNo: e.voucherNo,
            direction: e.voucherType === 'ADI' ? 'in' : 'out',
            date: e.entryDate,
            productName: prod ? `${prod.code} · ${prod.name}` : 'Stock Adjustment',
            reference: e.reference ?? e.memo ?? '',
            value: hideCost ? null : minorToNumber(agg?.valueMinor ?? 0n),
          };
        }),
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}

function drawBarcodeStripes(doc: PDFKit.PDFDocument, code: string, x: number, y: number, width: number, height: number) {
  let cursor = x;
  const maxX = x + width;

  doc.fillColor('#09090b');

  for (let i = 0; i < code.length && cursor < maxX - 3; i++) {
    const ch = code.charCodeAt(i);
    const barW = (ch % 3) + 1;
    const gapW = ((ch >> 2) % 2) + 1;

    doc.rect(cursor, y, barW, height).fill();
    cursor += barW + gapW;
  }
}

export async function renderShelfLabelsPdf(db: TallymaticDb, organizationId: string): Promise<Buffer> {
  const [overview, orgRow] = await Promise.all([
    getWarehousesAndUomsOverview(db, organizationId),
    withTenantTx(db, organizationId, async (tx) => {
      const [row] = await tx.select().from(organizations).where(eq(organizations.id, organizationId)).limit(1);

      return row;
    }),
  ]);
  const currency = orgRow?.baseCurrency ?? 'PKR';
  const labels = overview.labels.slice(0, 48);

  return renderPdfBuffer({ size: 'A4', margin: 0 }, (doc) => {
    const margin = 28;
    const cols = 3;
    const gap = 10;
    const cardW = (595.28 - margin * 2 - gap * (cols - 1)) / cols;
    const cardH = 104;
    const perPage = 18;

    doc.fillColor('#09090b').font('Helvetica-Bold').fontSize(11).text(
      safeText(`${orgRow?.name ?? 'Tallymatic'} - Printable Shelf & Warranty Labels (${labels.length})`),
      margin,
      20
    );

    if (labels.length === 0) {
      doc.fillColor('#71717a').font('Helvetica').fontSize(9).text('No active stock batches found to print labels.', margin, 50);

      return;
    }

    labels.forEach((lbl, idx) => {
      if (idx > 0 && idx % perPage === 0) {
        doc.addPage({ size: 'A4', margin: 0 });
      }

      const pageIdx = idx % perPage;
      const col = pageIdx % cols;
      const row = Math.floor(pageIdx / cols);
      const x = margin + col * (cardW + gap);
      const y = 44 + row * (cardH + gap);

      doc.roundedRect(x, y, cardW, cardH, 6).lineWidth(0.75).strokeColor('#d4d4d8').stroke();
      doc.fillColor('#09090b').font('Helvetica-Bold').fontSize(8.5).text(safeText(lbl.productCode), x + 8, y + 8, { width: cardW * 0.52, ellipsis: true, lineBreak: false });
      doc.fillColor('#059669').font('Courier-Bold').fontSize(8.5).text(formatMoney(lbl.salePrice, currency), x + cardW * 0.52, y + 8, { width: cardW * 0.44, align: 'right', lineBreak: false });
      doc.fillColor('#18181b').font('Helvetica').fontSize(8).text(safeText(lbl.productName), x + 8, y + 22, { width: cardW - 16, ellipsis: true, lineBreak: false });
      doc.fillColor('#52525b').font('Helvetica').fontSize(7).text(
        safeText(`Batch: ${lbl.lotCode} | ${lbl.warehouseName}`),
        x + 8,
        y + 35,
        { width: cardW - 16, ellipsis: true, lineBreak: false }
      );
      drawBarcodeStripes(doc, `${lbl.productCode}-${lbl.lotCode}`, x + 10, y + 50, cardW - 20, 26);
      doc.fillColor('#52525b').font('Courier').fontSize(6.5).text(safeText(lbl.qrPayload), x + 8, y + 82, { width: cardW - 16, align: 'center', ellipsis: true, lineBreak: false });
    });
  });
}
