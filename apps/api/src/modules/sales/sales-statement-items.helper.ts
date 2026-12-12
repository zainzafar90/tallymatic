import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm';
import {
  claims,
  products,
  salesInvoiceLines,
  salesInvoices,
  type TezAccountTx,
} from '@tezaccount/db';
import { minorStringToBigInt, minorToNumber, type StatementLineItemDto } from '@tezaccount/shared';
import { soldProductFields } from './sold-product-fields.js';

interface StatementEntry {
  journalId: string;
  docType: string;
  creditMinor: string;
}

export async function loadStatementItemsTx(
  tx: TezAccountTx,
  organizationId: string,
  customerId: string,
  entries: StatementEntry[],
  includeClaims: boolean,
  includeReturns = false
): Promise<Map<string, StatementLineItemDto[]>> {
  const map = new Map<string, StatementLineItemDto[]>();
  const journalIds = entries.filter(r => r.docType === 'SI' || r.docType === 'SC').map(r => r.journalId);
  const credits = new Map<string, string>();

  if (includeClaims) {
    for (const entry of entries) {
      if (entry.docType === 'CLM') {
        credits.set(entry.journalId, entry.creditMinor);
      }
    }
  }

  const invoiceItems = journalIds.length > 0
    ? await tx.select({
        journalId: salesInvoices.journalEntryId,
        docType: salesInvoices.docType,
        invoiceId: salesInvoices.id,
        lineId: salesInvoiceLines.id, serialNumber: salesInvoiceLines.serialNumber,
        canReturn: includeReturns ? sql<boolean>`
          ${salesInvoices.status} NOT IN ('draft', 'pending_approval', 'voided')
          AND ${salesInvoiceLines.qtyBase} > ${salesInvoiceLines.creditedQtyBase} + COALESCE((
            SELECT SUM(c.qty_base) FROM claims c
            WHERE c.organization_id = ${organizationId} AND c.source_invoice_line_id = ${salesInvoiceLines.id}
              AND c.claim_status <> 'rejected'
          ), 0)
        ` : sql<boolean>`false`,
        qty: salesInvoiceLines.qtyUom,
        unitPrice: salesInvoiceLines.unitPriceMinor,
        discount: salesInvoiceLines.discountMinor,
        tax: salesInvoiceLines.taxMinor,
        total: salesInvoiceLines.lineTotalMinor,
        ...soldProductFields,
      })
      .from(salesInvoices)
      .innerJoin(salesInvoiceLines, eq(salesInvoiceLines.invoiceId, salesInvoices.id))
      .innerJoin(products, eq(products.id, salesInvoiceLines.productId))
      .where(and(
        eq(salesInvoices.organizationId, organizationId),
        eq(salesInvoiceLines.organizationId, organizationId),
        eq(products.organizationId, organizationId),
        eq(salesInvoices.customerId, customerId),
        ne(salesInvoices.origin, 'opening_balance'),
        inArray(salesInvoices.journalEntryId, journalIds)
      ))
      .orderBy(asc(salesInvoiceLines.lineNo), asc(salesInvoiceLines.id))
    : [];

  for (const line of invoiceItems) {
    if (!line.journalId) {
      continue;
    }

    const list = map.get(line.journalId) ?? [];
    const item = {
      productCode: line.productCode,
      productName: line.productName, ...line.serialNumber ? { serialNumber: line.serialNumber } : {},
      qty: Number(line.qty),
      unitPrice: minorToNumber(line.unitPrice),
      unitPriceMinor: line.unitPrice.toString(),
      taxMinor: line.tax.toString(),
      lineTotal: minorToNumber(line.total),
      lineTotalMinor: line.total.toString(),
    };

    list.push(line.docType === 'SC'
      ? { ...item, kind: 'credit' }
      : {
          ...item, kind: 'invoice', discountMinor: line.discount.toString(),
          returnTarget: line.canReturn ? { invoiceId: line.invoiceId, lineId: line.lineId } : undefined,
        });
    map.set(line.journalId, list);
  }

  if (credits.size === 0) {
    return map;
  }

  const claimItems = await tx.select({
    journalId: claims.journalEntryId,
    qty: claims.qtyBase,
    invoiceId: salesInvoices.id,
    invoiceNumber: salesInvoices.invoiceNumber,
    lineNo: salesInvoiceLines.lineNo,
    ...soldProductFields,
  })
    .from(claims)
    .innerJoin(salesInvoices, eq(salesInvoices.id, claims.sourceInvoiceId))
    .innerJoin(salesInvoiceLines, and(eq(salesInvoiceLines.id, claims.sourceInvoiceLineId), eq(salesInvoiceLines.invoiceId, salesInvoices.id)))
    .innerJoin(products, eq(products.id, salesInvoiceLines.productId))
    .where(and(
      eq(claims.organizationId, organizationId),
      eq(salesInvoices.organizationId, organizationId),
      eq(salesInvoiceLines.organizationId, organizationId),
      eq(products.organizationId, organizationId),
      eq(claims.customerId, customerId),
      eq(salesInvoices.customerId, customerId),
      eq(claims.direction, 'customer_claim'),
      eq(claims.resolution, 'invoice_credit'),
      inArray(claims.journalEntryId, [...credits.keys()])
    ));

  for (const line of claimItems) {
    const postedCredit = line.journalId && credits.get(line.journalId);

    if (!line.journalId || !postedCredit) {
      continue;
    }

    map.set(line.journalId, [{
      kind: 'claim', resolution: 'invoice_credit',
      sourceInvoiceId: line.invoiceId, sourceInvoiceNumber: line.invoiceNumber, sourceLineNo: line.lineNo,
      productCode: line.productCode, productName: line.productName, qty: Number(line.qty),
      lineTotal: minorToNumber(minorStringToBigInt(postedCredit)), lineTotalMinor: postedCredit,
    }]);
  }

  return map;
}
