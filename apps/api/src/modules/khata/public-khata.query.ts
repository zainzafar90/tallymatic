import { and, desc, eq, inArray } from 'drizzle-orm';
import {
  businessUnits,
  claims,
  customers,
  interUnitClearingEntries,
  invoiceUnitSlices,
  organizations,
  products,
  receiptUnitAllocations,
  salesInvoiceLines,
  salesInvoices,
  salesReceipts,
  stockLots,
  withTenantTx,
  type TezAccountDb,
} from '@tezaccount/db';
import { queryPartyBalancesAsOfTx } from '../ledger/party-ledger.query.js';
import { mapCustomersForKhata } from './khata-customer-mapper.js';

/* Scoped single-party public statement lookup by unguessable token */
export async function getPublicKhataByToken(
  adminDb: TezAccountDb,
  appDb: TezAccountDb,
  token: string
) {
  const [match] = await adminDb
    .select({
      organizationId: customers.organizationId,
      customerId: customers.id,
      portalEnabled: customers.portalEnabled,
      status: customers.status,
    })
    .from(customers)
    .where(eq(customers.liveKhataToken, token))
    .limit(1);

  if (!match || !match.portalEnabled || match.status !== 'active') {
    return null;
  }

  return withTenantTx(appDb, match.organizationId, async (tx) => {
    const [org] = await tx.select().from(organizations).where(eq(organizations.id, match.organizationId));
    const [customer] = await tx.select().from(customers).where(eq(customers.id, match.customerId));

    if (!org || !customer || !customer.portalEnabled || customer.status !== 'active') {
      return null;
    }

    const units = await tx.select().from(businessUnits);
    const prods = await tx.select().from(products);
    const invs = await tx
      .select()
      .from(salesInvoices)
      .where(eq(salesInvoices.customerId, customer.id))
      .orderBy(desc(salesInvoices.createdAt));
    const invIds = invs.map((inv) => inv.id);
    const invLines =
      invIds.length > 0
        ? await tx.select().from(salesInvoiceLines).where(inArray(salesInvoiceLines.invoiceId, invIds))
        : [];
    const lotIds = [...new Set(invLines.map((line) => line.lotId).filter((id): id is string => Boolean(id)))];
    const lots = lotIds.length > 0 ? await tx.select().from(stockLots).where(inArray(stockLots.id, lotIds)) : [];
    const slices =
      invIds.length > 0
        ? await tx
            .select()
            .from(invoiceUnitSlices)
            .where(and(eq(invoiceUnitSlices.documentType, 'SI'), inArray(invoiceUnitSlices.documentId, invIds)))
        : [];
    const recs = await tx
      .select()
      .from(salesReceipts)
      .where(eq(salesReceipts.customerId, customer.id))
      .orderBy(desc(salesReceipts.createdAt));
    const recIds = recs.map((rec) => rec.id);
    const recAllocs =
      recIds.length > 0
        ? await tx
            .select()
            .from(receiptUnitAllocations)
            .where(inArray(receiptUnitAllocations.settlementId, recIds))
        : [];
    const custClaims = await tx
      .select()
      .from(claims)
      .where(eq(claims.customerId, customer.id))
      .orderBy(desc(claims.createdAt));
    const claimIds = custClaims.map((item) => item.id);
    const clearings =
      claimIds.length > 0
        ? await tx
            .select()
            .from(interUnitClearingEntries)
            .where(
              and(
                eq(interUnitClearingEntries.sourceEntityType, 'claim'),
                inArray(interUnitClearingEntries.sourceEntityId, claimIds)
              )
            )
        : [];

    const ledgerBalanceByPartyId = await queryPartyBalancesAsOfTx(tx, match.organizationId, 'customer');
    const [party] = mapCustomersForKhata({
      customers: [customer],
      units,
      invoices: invs,
      invoiceLines: invLines,
      slices,
      receipts: recs,
      allocations: recAllocs,
      claims: custClaims,
      clearings,
      products: prods,
      lots,
      ledgerBalanceByPartyId,
    });

    if (!party) {
      return null;
    }

    /* Strip token, internal supplier warranty, RMA status, priorityRank, and internal notes from public view */
    const sanitizedParty = {
      ...party,
      liveKhataToken: '',
      receipts: party.receipts.map(receipt => ({ ...receipt, notes: undefined })),
      invoices: party.invoices.map((inv) => ({
        ...inv,
        lines: inv.lines.map((line) => ({
          ...line,
          lotSupplierWarrantyUntil: null,
        })),
        unitSlices: inv.unitSlices.map((sl) => ({ ...sl, priorityRank: 0 })),
      })),
      claims: party.claims.map((cl) => ({
        ...cl,
        reason: 'Warranty claim',
        supplierRmaStatus: 'customer_logged',
        interUnitClearings: [],
      })),
    };

    return {
      shopName: org.name,
      currency: org.baseCurrency,
      party: sanitizedParty,
    };
  });
}
