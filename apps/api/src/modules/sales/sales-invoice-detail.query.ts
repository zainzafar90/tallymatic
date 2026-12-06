import { and, asc, eq } from 'drizzle-orm';
import {
  accounts,
  businessUnits,
  costLayerConsumptions,
  customers,
  invoiceUnitSlices,
  journalLines,
  organizations,
  products,
  salesInvoiceLines,
  salesInvoices,
  stockLots,
  withTenantTx,
  type TallymaticDb,
} from '@tallymatic/db';
import { minorToNumber } from '@tallymatic/shared';
import { NotFoundError } from '../../infra/errors.js';

export async function getSalesInvoiceDetail(db: TallymaticDb, organizationId: string, invoiceId: string) {
  return withTenantTx(db, organizationId, async (tx) => {
    const [[org], [inv]] = await Promise.all([
      tx.select().from(organizations).where(eq(organizations.id, organizationId)).limit(1),
      tx.select().from(salesInvoices).where(and(eq(salesInvoices.id, invoiceId), eq(salesInvoices.organizationId, organizationId))).limit(1),
    ]);

    if (!inv) {
      throw new NotFoundError('Sales document not found');
    }

    const [[cust], lines, slices, prodRows, unitRows, lotRows, jLines, acctRows, fifoRows] = await Promise.all([
      tx.select().from(customers).where(and(eq(customers.id, inv.customerId), eq(customers.organizationId, organizationId))).limit(1),
      tx.select().from(salesInvoiceLines).where(and(eq(salesInvoiceLines.invoiceId, inv.id), eq(salesInvoiceLines.organizationId, organizationId))).orderBy(asc(salesInvoiceLines.lineNo)),
      tx.select().from(invoiceUnitSlices).where(and(eq(invoiceUnitSlices.organizationId, organizationId), eq(invoiceUnitSlices.documentType, 'SI'), eq(invoiceUnitSlices.documentId, inv.id))),
      tx.select().from(products).where(eq(products.organizationId, organizationId)),
      tx.select().from(businessUnits).where(eq(businessUnits.organizationId, organizationId)),
      tx.select().from(stockLots).where(eq(stockLots.organizationId, organizationId)),
      inv.journalEntryId ? tx.select().from(journalLines).where(and(eq(journalLines.journalEntryId, inv.journalEntryId), eq(journalLines.organizationId, organizationId))).orderBy(asc(journalLines.lineNo)) : Promise.resolve([]),
      tx.select().from(accounts).where(eq(accounts.organizationId, organizationId)),
      tx.select().from(costLayerConsumptions).where(and(eq(costLayerConsumptions.consumerId, inv.id), eq(costLayerConsumptions.organizationId, organizationId))),
    ]);
    const prodById = new Map(prodRows.map((p) => [p.id, p]));
    const unitById = new Map(unitRows.map((u) => [u.id, u.name]));
    const lotById = new Map(lotRows.map((l) => [l.id, l.lotCode]));
    const acctById = new Map(acctRows.map((a) => [a.id, a]));

    return {
      org: { name: org?.name ?? 'Tallymatic ERP', currency: org?.baseCurrency ?? 'PKR', fiscalMode: org?.fiscalMode ?? 'off' },
      invoice: {
        id: inv.id, docType: inv.docType, invoiceNumber: inv.invoiceNumber, invoiceDate: inv.invoiceDate,
        dueDate: inv.dueDate, status: inv.status, reference: inv.reference ?? '', notes: inv.notes ?? '',
        subtotal: minorToNumber(inv.subtotalMinor), discount: minorToNumber(inv.discountMinor),
        tax: minorToNumber(inv.taxMinor), total: minorToNumber(inv.totalMinor),
        paid: minorToNumber(inv.paidMinor), credited: minorToNumber(inv.creditedMinor), balanceDue: minorToNumber(inv.balanceDueMinor),
      },
      customer: {
        id: cust?.id ?? '', name: cust?.businessName ?? 'Customer', accountNumber: cust?.accountNumber ?? '',
        phone: cust?.phone ?? '', address: cust?.billingAddress ?? '', liveKhataToken: cust?.liveKhataToken ?? '',
      },
      lines: lines.map((l) => {
        const prod = prodById.get(l.productId);

        return {
          id: l.id, productId: l.productId, productCode: prod?.code ?? '', productName: prod?.name ?? 'Item',
          unitName: unitById.get(l.businessUnitId) ?? 'General', lotCode: l.lotId ? (lotById.get(l.lotId) ?? '') : '',
          qty: Number(l.qtyBase), creditedQty: Number(l.creditedQtyBase), unitPrice: minorToNumber(l.unitPriceMinor),
          discount: minorToNumber(l.discountMinor), tax: minorToNumber(l.taxMinor), lineTotal: minorToNumber(l.lineTotalMinor),
          claimExpiresAt: l.claimExpiresAt,
        };
      }),
      slices: slices.map((s) => ({
        unitName: unitById.get(s.businessUnitId) ?? 'General',
        original: minorToNumber(s.originalAmountMinor), paid: minorToNumber(s.paidAmountMinor),
        credited: minorToNumber(s.creditedAmountMinor), remaining: minorToNumber(s.remainingAmountMinor),
      })),
      journalLines: jLines.map((jl) => {
        const a = acctById.get(jl.accountId);

        return {
          code: a?.code ?? '', account: a?.name ?? '', description: jl.description ?? '',
          debit: minorToNumber(jl.debitBaseMinor), credit: minorToNumber(jl.creditBaseMinor),
        };
      }),
      fifoConsumptions: fifoRows.map((c) => ({
        qtyConsumed: Number(c.qtyConsumedBase), unitCost: minorToNumber(c.unitTotalCostMinor), totalCost: minorToNumber(c.totalCostMinor),
      })),
    };
  });
}
