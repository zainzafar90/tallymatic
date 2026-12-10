import { and, asc, eq, sql } from 'drizzle-orm';
import {
  businessUnits, customers, organizations, products, salesInvoices, salesOrderLines,
  salesOrders, withTenantTx, type TallymaticDb,
} from '@tallymatic/db';
import { minorToNumber } from '@tallymatic/shared';
import { NotFoundError } from '../../infra/errors.js';
import { canActorViewPublicKhata, type ActorRole } from '../../infra/tenant-context.js';
import { queryPartyBalancesAsOfTx } from '../ledger/party-ledger.query.js';
import { mapOrgLetterhead } from '../pdf/pdf-core.helper.js';

export async function getSalesQuotationDetail(
  db: TallymaticDb,
  organizationId: string,
  quoteId: string,
  actor?: { actorRole?: ActorRole; isOrgAdmin?: boolean; permissions?: Record<string, string[]> }
) {
  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const [[org], [quote]] = await Promise.all([
        tx.select().from(organizations).where(eq(organizations.id, organizationId)).limit(1),
        tx
          .select()
          .from(salesOrders)
          .where(and(eq(salesOrders.organizationId, organizationId), eq(salesOrders.id, quoteId), eq(salesOrders.docType, 'SQ')))
          .limit(1),
      ]);

      if (!quote) {
        throw new NotFoundError(`Sales quotation not found: ${quoteId}`);
      }

      const [[cust], lineRows, prodRows, unitRows, [liveInv], balMap] = await Promise.all([
        tx.select().from(customers).where(and(eq(customers.organizationId, organizationId), eq(customers.id, quote.customerId))).limit(1),
        tx
          .select()
          .from(salesOrderLines)
          .where(and(eq(salesOrderLines.organizationId, organizationId), eq(salesOrderLines.orderId, quote.id)))
          .orderBy(asc(salesOrderLines.lineNo)),
        tx.select().from(products).where(eq(products.organizationId, organizationId)),
        tx.select().from(businessUnits).where(eq(businessUnits.organizationId, organizationId)),
        tx
          .select({ id: salesInvoices.id, invoiceNumber: salesInvoices.invoiceNumber })
          .from(salesInvoices)
          .where(and(eq(salesInvoices.organizationId, organizationId), eq(salesInvoices.sourceOrderId, quote.id), sql`${salesInvoices.status} <> 'voided'`))
          .limit(1),
        queryPartyBalancesAsOfTx(tx, organizationId, 'customer'),
      ]);

      const prodById = new Map(prodRows.map((p) => [p.id, p]));
      const unitById = new Map(unitRows.map((u) => [u.id, u.name]));
      const mappedLines = lineRows.map((l) => {
        const prod = prodById.get(l.productId);

        return {
          id: l.id,
          lineNo: l.lineNo,
          productId: l.productId,
          productCode: prod?.code ?? '',
          productName: prod?.name ?? 'Item',
          businessUnitId: l.businessUnitId,
          unitName: unitById.get(l.businessUnitId) ?? 'General',
          qty: Number(l.qtyOrdered),
          unitPrice: minorToNumber(l.unitPriceMinor),
          discountPct: l.discountBps / 100,
          taxRatePct: l.taxBps / 100,
          lineTotal: minorToNumber(l.lineTotalMinor),
        };
      });

      const totalQty = mappedLines.reduce((sum, l) => sum + l.qty, 0);

      return {
        org: mapOrgLetterhead(org),
        quotation: {
          id: quote.id,
          docType: quote.docType,
          docNumber: quote.docNumber,
          reference: quote.reference ?? '',
          docDate: quote.docDate,
          dueDate: quote.dueDate ?? quote.docDate,
          status: quote.status,
          version: quote.version,
          notes: quote.notes ?? '',
          salespersonId: quote.salespersonId ?? '',
          total: minorToNumber(quote.totalMinor),
          totalQty,
          updatedAt: quote.updatedAt.toISOString(),
          convertedInvoiceId: liveInv?.id ?? null,
          convertedInvoiceNumber: liveInv?.invoiceNumber ?? null,
        },
        customer: {
          id: cust?.id ?? quote.customerId,
          accountNumber: cust?.accountNumber ?? '',
          name: cust?.businessName ?? 'Customer',
          phone: cust?.phone ?? '',
          address: cust?.billingAddress ?? '',
          creditLimit: minorToNumber(cust?.creditLimitMinor ?? 0n),
          openBalance: minorToNumber(balMap.get(quote.customerId) ?? 0n),
          liveKhataToken: canActorViewPublicKhata(actor) && cust?.portalEnabled && cust.status === 'active'
            ? (cust.liveKhataToken ?? '')
            : '',
        },
        lines: mappedLines,
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}

export type SalesQuotationDetail = Awaited<ReturnType<typeof getSalesQuotationDetail>>;
