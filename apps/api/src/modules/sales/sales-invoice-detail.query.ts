import { and, asc, eq, getTableColumns, inArray, ne, sql } from 'drizzle-orm';
import {
  accounts,
  businessUnits,
  claims,
  costLayerConsumptions,
  customers,
  invoiceUnitSlices,
  journalLines,
  priceLists,
  products,
  salesInvoiceLines,
  salesInvoices,
  stockLots,
  withTenantTx,
  type TezAccountDb,
} from '@tezaccount/db';
import { minorToNumber } from '@tezaccount/shared';
import { ForbiddenError, NotFoundError } from '../../infra/errors.js';
import { canActorViewPublicKhata, hasActorPermission, type ActorRole } from '../../infra/tenant-context.js';
import { COST_SENSITIVE_NOMINAL_CODES } from '../ledger/cost-mask.helper.js';
import { isCostHiddenForActorTx } from '../pdf/pdf-access.helper.js';
import { loadOrgLetterheadTx } from '../pdf/pdf-letterhead.query.js';
import { soldProductFields } from './sold-product-fields.js';

export interface InvoiceDetailActor {
  actorId?: string;
  actorRole: ActorRole;
  isOrgAdmin?: boolean;
  hideCostAndMargin?: boolean;
  permissions?: Record<string, string[]>;
}

export async function getSalesInvoiceDetail(
  db: TezAccountDb,
  organizationId: string,
  invoiceId: string,
  actor?: InvoiceDetailActor
) {
  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const [org, [inv], hideCostPolicy] = await Promise.all([
        loadOrgLetterheadTx(tx, organizationId),
        tx.select().from(salesInvoices).where(and(eq(salesInvoices.id, invoiceId), eq(salesInvoices.organizationId, organizationId))).limit(1),
        actor
          ? isCostHiddenForActorTx(tx, organizationId, actor.actorId, actor.actorRole, actor.permissions)
          : Promise.resolve(false),
      ]);
      const hideCost = Boolean(actor?.hideCostAndMargin || hideCostPolicy);

      if (!inv) {
        throw new NotFoundError('Sales document not found');
      }

      const requiredScope = inv.docType === 'SC' ? 'sales_credits' : 'sales_invoices';

      if (actor && !hasActorPermission(actor, requiredScope, 'view')) {
        throw new ForbiddenError(`Permission "${requiredScope}:view" is required to view this document`);
      }

      const [[cust], [priceList], lines, slices, jLines] = await Promise.all([
        tx.select().from(customers).where(and(eq(customers.id, inv.customerId), eq(customers.organizationId, organizationId))).limit(1),
        inv.priceListId
          ? tx.select({ name: priceLists.name }).from(priceLists).where(and(eq(priceLists.id, inv.priceListId), eq(priceLists.organizationId, organizationId))).limit(1)
          : Promise.resolve([]),
        tx.select({ ...getTableColumns(salesInvoiceLines), ...soldProductFields }).from(salesInvoiceLines)
          .innerJoin(products, and(eq(products.organizationId, organizationId), eq(products.id, salesInvoiceLines.productId)))
          .where(and(eq(salesInvoiceLines.invoiceId, inv.id), eq(salesInvoiceLines.organizationId, organizationId)))
          .orderBy(asc(salesInvoiceLines.lineNo)),
        tx.select().from(invoiceUnitSlices).where(and(eq(invoiceUnitSlices.organizationId, organizationId), eq(invoiceUnitSlices.documentType, inv.docType), eq(invoiceUnitSlices.documentId, inv.id))),
        inv.journalEntryId ? tx.select().from(journalLines).where(and(eq(journalLines.journalEntryId, inv.journalEntryId), eq(journalLines.organizationId, organizationId))).orderBy(asc(journalLines.lineNo)) : Promise.resolve([]),
      ]);
      const lineIds = lines.map((l) => l.id);
      const claimedRows = lineIds.length ? await tx.select({
        lineId: claims.sourceInvoiceLineId, qty: sql<string>`sum(${claims.qtyBase})`,
      }).from(claims).where(and(
        eq(claims.organizationId, organizationId), eq(claims.sourceInvoiceId, inv.id), ne(claims.claimStatus, 'rejected')
      )).groupBy(claims.sourceInvoiceLineId) : [];
      const claimedByLine = new Map(claimedRows.map(row => [row.lineId, Number(row.qty)]));
      let fifoRows: Array<typeof costLayerConsumptions.$inferSelect> = [];

      if (!hideCost) {
        fifoRows = lineIds.length > 0
          ? await tx.select().from(costLayerConsumptions).where(and(eq(costLayerConsumptions.organizationId, organizationId), inArray(costLayerConsumptions.invoiceLineId, lineIds)))
          : await tx.select().from(costLayerConsumptions).where(and(eq(costLayerConsumptions.organizationId, organizationId), eq(costLayerConsumptions.consumerType, inv.docType), eq(costLayerConsumptions.consumerId, inv.id)));
      }

      const lotIds = [...new Set(lines.map((l) => l.lotId).filter((id): id is string => Boolean(id)))];
      const unitIds = [...new Set([...lines.map((l) => l.businessUnitId), ...slices.map((s) => s.businessUnitId)])];
      const acctIds = [...new Set(jLines.map((jl) => jl.accountId))];

      const [lotRows, unitRows, acctRows] = await Promise.all([
        lotIds.length > 0 ? tx.select({ id: stockLots.id, lotCode: stockLots.lotCode }).from(stockLots).where(and(eq(stockLots.organizationId, organizationId), inArray(stockLots.id, lotIds))) : Promise.resolve([]),
        unitIds.length > 0 ? tx.select({ id: businessUnits.id, name: businessUnits.name }).from(businessUnits).where(and(eq(businessUnits.organizationId, organizationId), inArray(businessUnits.id, unitIds))) : Promise.resolve([]),
        acctIds.length > 0 ? tx.select({ id: accounts.id, code: accounts.code, name: accounts.name }).from(accounts).where(and(eq(accounts.organizationId, organizationId), inArray(accounts.id, acctIds))) : Promise.resolve([]),
      ]);

      const unitById = new Map(unitRows.map((u) => [u.id, u.name]));
      const lotById = new Map(lotRows.map((l) => [l.id, l.lotCode]));
      const acctById = new Map(acctRows.map((a) => [a.id, a]));
      const visibleJournalLines = jLines
        .map((jl) => {
          const a = acctById.get(jl.accountId);

          return {
            code: a?.code ?? '', account: a?.name ?? '', description: jl.description ?? '',
            debit: minorToNumber(jl.debitBaseMinor), credit: minorToNumber(jl.creditBaseMinor),
          };
        })
        .filter((jl) => !hideCost || !COST_SENSITIVE_NOMINAL_CODES.has(jl.code));

      const canViewKhataLink = canActorViewPublicKhata(actor);

      return {
        org,
        hideCostAndMargin: hideCost,
        invoice: {
          id: inv.id, docType: inv.docType, origin: inv.origin, invoiceNumber: inv.invoiceNumber, invoiceDate: inv.invoiceDate,
          dueDate: inv.dueDate, status: inv.status, reference: inv.reference ?? '', notes: inv.notes ?? '',
          priceListId: inv.priceListId ?? null, priceListName: priceList?.name ?? null,
          fbrInvoiceNumber: inv.fbrInvoiceNumber ?? '',
          subtotal: minorToNumber(inv.subtotalMinor), discount: minorToNumber(inv.discountMinor),
          tax: minorToNumber(inv.taxMinor), total: minorToNumber(inv.totalMinor),
          paid: minorToNumber(inv.paidMinor), credited: minorToNumber(inv.creditedMinor), balanceDue: minorToNumber(inv.balanceDueMinor),
        },
        customer: {
          id: cust?.id ?? '', name: cust?.businessName ?? 'Customer', accountNumber: cust?.accountNumber ?? '',
          phone: cust?.phone ?? '', address: cust?.billingAddress ?? '',
          liveKhataToken: canViewKhataLink && cust?.portalEnabled && cust.status === 'active'
            ? (cust.liveKhataToken ?? '')
            : '',
        },
        lines: lines.map((l) => ({
          id: l.id, productId: l.productId, productCode: l.productCode, productName: l.productName,
          businessUnitId: l.businessUnitId, unitName: unitById.get(l.businessUnitId) ?? 'General', serialNumber: l.serialNumber, lotCode: l.lotId ? (lotById.get(l.lotId) ?? '') : '',
          qty: Number(l.qtyUom), qtyBase: Number(l.qtyBase), claimedQty: claimedByLine.get(l.id) ?? 0, creditedQty: Number(l.creditedQtyBase),
          unitPrice: minorToNumber(l.unitPriceMinor),
          listPrice: l.listPriceMinor !== null ? minorToNumber(l.listPriceMinor) : null,
          priceSource: l.priceSource,
          discount: minorToNumber(l.discountMinor),
          tax: minorToNumber(l.taxMinor), lineTotal: minorToNumber(l.lineTotalMinor), claimExpiresAt: l.claimExpiresAt,
        })),
        slices: slices.map((s) => ({
          businessUnitId: s.businessUnitId,
          unitName: unitById.get(s.businessUnitId) ?? 'General',
          original: minorToNumber(s.originalAmountMinor), paid: minorToNumber(s.paidAmountMinor),
          credited: minorToNumber(s.creditedAmountMinor), remaining: minorToNumber(s.remainingAmountMinor),
        })),
        journalLines: visibleJournalLines,
        fifoConsumptions: fifoRows.map((c) => ({
          qtyConsumed: Number(c.qtyConsumedBase), unitCost: minorToNumber(c.unitTotalCostMinor), totalCost: minorToNumber(c.totalCostMinor),
        })),
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}
