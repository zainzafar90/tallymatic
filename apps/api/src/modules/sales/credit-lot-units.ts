import { and, eq, inArray, sql } from 'drizzle-orm';
import { auditLogs, salesInvoiceLines, salesInvoices, type stockLots, type TezAccountTx } from '@tezaccount/db';

type CreditLot = Pick<typeof stockLots.$inferSelect, 'id' | 'serialNumber' | 'lotCode' | 'sourceDocType' | 'sourceDocId' | 'productId'>;

interface CreditLine {
  businessUnitId: string;
  lineNo: number;
  serialNumber: string | null;
  creditNumber: string;
  productCode: string | null;
  lotIds: unknown;
}

export function creditLotUnit(lot: CreditLot, lines: CreditLine[]): string | undefined {
  let candidates = lines;

  if (lines.some(line => line.lotIds !== null)) {
    candidates = lines.filter(line => Array.isArray(line.lotIds) && line.lotIds.includes(lot.id));
  } else if (lot.serialNumber && lines.some(line => line.serialNumber)) {
    candidates = lines.filter(line => line.serialNumber === lot.serialNumber);
  } else if (new Set(lines.map(line => line.businessUnitId)).size > 1) {
    /* Legacy duplicate products carry line and split suffixes. */
    candidates = lines.filter(line => {
      const prefix = `${line.creditNumber}-${line.productCode}-L${line.lineNo}`;

      return line.productCode && lot.lotCode.startsWith(prefix) && /^(?:-[1-9]\d*)?$/.test(lot.lotCode.slice(prefix.length));
    });
  }

  const units = new Set(candidates.map(line => line.businessUnitId));

  return units.size === 1 ? candidates[0]?.businessUnitId : undefined;
}

export async function loadCreditLotUnitsTx(tx: TezAccountTx, organizationId: string, lots: CreditLot[]) {
  const units = new Map<string, string>();
  const ids = [...new Set(lots.flatMap(lot => lot.sourceDocType === 'SC' && lot.sourceDocId ? [lot.sourceDocId] : []))];

  if (ids.length === 0) {
    return units;
  }

  const rows = await tx.select({
    creditId: salesInvoices.id, creditNumber: salesInvoices.invoiceNumber, productId: salesInvoiceLines.productId,
    lineNo: salesInvoiceLines.lineNo, businessUnitId: salesInvoiceLines.businessUnitId,
    serialNumber: salesInvoiceLines.serialNumber, productCode: salesInvoiceLines.soldProductCode,
    lotIds: sql<unknown>`${auditLogs.diffJson}->'sourceLines'->(${salesInvoiceLines.lineNo} - 1)->'restockLotIds'`,
  }).from(salesInvoices)
    .innerJoin(salesInvoiceLines, eq(salesInvoiceLines.invoiceId, salesInvoices.id))
    .leftJoin(auditLogs, and(
      eq(auditLogs.organizationId, organizationId), eq(auditLogs.entityType, 'sales_credit'),
      eq(auditLogs.entityId, salesInvoices.id), eq(auditLogs.eventType, 'post')
    ))
    .where(and(eq(salesInvoices.organizationId, organizationId), eq(salesInvoices.docType, 'SC'), inArray(salesInvoices.id, ids)));
  const byProduct = new Map<string, CreditLine[]>();

  for (const row of rows) {
    const key = row.creditId + '/' + row.productId;
    const lines = byProduct.get(key) ?? [];

    lines.push(row);
    byProduct.set(key, lines);
  }

  for (const lot of lots) {
    if (lot.sourceDocType !== 'SC') {
      continue;
    }

    const lines = byProduct.get(lot.sourceDocId + '/' + lot.productId);
    const unit = lines && creditLotUnit(lot, lines);

    if (unit) {
      units.set(lot.id, unit);
    }
  }

  return units;
}
