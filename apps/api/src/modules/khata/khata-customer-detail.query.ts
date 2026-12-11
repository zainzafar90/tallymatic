import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import {
  accounts, businessUnits, claims, customers, interUnitClearingEntries, invoiceUnitSlices,
  journalEntries, journalLines, products, receiptUnitAllocations, salesInvoiceLines,
  salesInvoices, salesReceipts, stockLots, withTenantTx, type TezAccountDb,
} from '@tezaccount/db';
import { NotFoundError } from '../../infra/errors.js';
import { canActorViewPublicKhata, type ActorRole } from '../../infra/tenant-context.js';
import { isCostDerivedClearing } from '../ledger/cost-mask.helper.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';
import { isCostHiddenForActorTx } from '../pdf/pdf-access.helper.js';
import { mapCustomersForKhata } from './khata-customer-mapper.js';

export interface KhataActorContext {
  actorId?: string;
  actorRole: ActorRole;
  isOrgAdmin?: boolean;
  hideCostAndMargin?: boolean;
  permissions?: Record<string, string[]>;
}

export async function getKhataCustomerDetail(
  db: TezAccountDb,
  organizationId: string,
  customerId: string,
  actor?: KhataActorContext
) {
  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const [customer] = await tx
        .select()
        .from(customers)
        .where(and(eq(customers.organizationId, organizationId), eq(customers.id, customerId)))
        .limit(1);

      if (!customer) {
        throw new NotFoundError(`Customer not found: ${customerId}`);
      }

      const hideCost = actor
        ? await isCostHiddenForActorTx(tx, organizationId, actor.actorId, actor.actorRole, actor.permissions, actor.hideCostAndMargin)
        : false;
      const hideTokens = !canActorViewPublicKhata(actor);
      const unitRows = await tx
        .select()
        .from(businessUnits)
        .where(eq(businessUnits.organizationId, organizationId))
        .orderBy(asc(businessUnits.priorityRank));

      const [balRow] = await tx
        .select({
          debit: sql<string>`COALESCE(SUM(${journalLines.debitBaseMinor}), 0)::text`,
          credit: sql<string>`COALESCE(SUM(${journalLines.creditBaseMinor}), 0)::text`,
        })
        .from(journalLines)
        .innerJoin(journalEntries, eq(journalLines.journalEntryId, journalEntries.id))
        .innerJoin(accounts, eq(journalLines.accountId, accounts.id))
        .where(
          and(
            eq(journalLines.organizationId, organizationId),
            eq(journalLines.partyType, 'customer'),
            eq(journalLines.partyId, customerId),
            inArray(accounts.code, [NOMINAL_CODES.DEBTORS, NOMINAL_CODES.CUSTOMER_ADVANCE]),
            inArray(journalEntries.status, ['posted', 'reversed'])
          )
        );
      const ledgerBalanceByPartyId = new Map<string, bigint>([
        [customerId, BigInt(balRow?.debit ?? '0') - BigInt(balRow?.credit ?? '0')],
      ]);

      const invoiceRows = await tx
        .select()
        .from(salesInvoices)
        .where(and(eq(salesInvoices.organizationId, organizationId), eq(salesInvoices.customerId, customerId)))
        .orderBy(asc(salesInvoices.invoiceDate), asc(salesInvoices.createdAt), asc(salesInvoices.id));
      const receiptRows = await tx
        .select()
        .from(salesReceipts)
        .where(and(eq(salesReceipts.organizationId, organizationId), eq(salesReceipts.customerId, customerId)))
        .orderBy(desc(salesReceipts.createdAt));
      const claimRows = await tx
        .select()
        .from(claims)
        .where(and(eq(claims.organizationId, organizationId), eq(claims.customerId, customerId)))
        .orderBy(desc(claims.createdAt));

      const invIds = invoiceRows.map((i) => i.id);
      const rcpIds = receiptRows.map((r) => r.id);
      const claimIds = claimRows.map((c) => c.id);

      const invoiceLineRows = invIds.length > 0
        ? await tx.select().from(salesInvoiceLines).where(and(eq(salesInvoiceLines.organizationId, organizationId), inArray(salesInvoiceLines.invoiceId, invIds)))
        : [];
      const sliceRows = invIds.length > 0
        ? await tx.select().from(invoiceUnitSlices).where(and(eq(invoiceUnitSlices.organizationId, organizationId), eq(invoiceUnitSlices.documentType, 'SI'), inArray(invoiceUnitSlices.documentId, invIds)))
        : [];
      const allocRows = rcpIds.length > 0
        ? await tx.select().from(receiptUnitAllocations).where(and(eq(receiptUnitAllocations.organizationId, organizationId), eq(receiptUnitAllocations.settlementType, 'SR'), inArray(receiptUnitAllocations.settlementId, rcpIds)))
        : [];
      const rawClearingRows = claimIds.length > 0
        ? await tx
            .select()
            .from(interUnitClearingEntries)
            .where(
              and(
                eq(interUnitClearingEntries.organizationId, organizationId),
                eq(interUnitClearingEntries.sourceEntityType, 'claim'),
                inArray(interUnitClearingEntries.sourceEntityId, claimIds)
              )
            )
        : [];
      const clearingRows = hideCost ? rawClearingRows.filter((c) => !isCostDerivedClearing(c)) : rawClearingRows;

      const prodIds = [...new Set([...invoiceLineRows.map((l) => l.productId), ...claimRows.map((c) => c.productId)])];
      const lotIds = [...new Set(invoiceLineRows.map((l) => l.lotId).filter((x): x is string => Boolean(x)))];
      const productRows = prodIds.length > 0
        ? await tx.select().from(products).where(and(eq(products.organizationId, organizationId), inArray(products.id, prodIds)))
        : [];
      const lotRows = lotIds.length > 0
        ? await tx.select({ id: stockLots.id, lotCode: stockLots.lotCode }).from(stockLots).where(and(eq(stockLots.organizationId, organizationId), inArray(stockLots.id, lotIds)))
        : [];

      const [mapped] = mapCustomersForKhata({
        customers: [customer],
        units: unitRows,
        invoices: invoiceRows,
        invoiceLines: invoiceLineRows,
        slices: sliceRows,
        receipts: receiptRows,
        allocations: allocRows,
        claims: claimRows,
        clearings: clearingRows,
        products: productRows,
        lots: lotRows,
        ledgerBalanceByPartyId,
      });

      if (!mapped) {
        throw new NotFoundError(`Customer not found: ${customerId}`);
      }

      return {
        customer: hideTokens ? { ...mapped, liveKhataToken: '' } : mapped,
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}
