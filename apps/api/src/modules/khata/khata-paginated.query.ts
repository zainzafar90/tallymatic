import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { addDaysIso } from '@tezaccount/accounting-core';
import {
  accounts, businessUnits, claims, customers, interUnitClearingEntries, invoiceUnitSlices,
  journalEntries, journalLines, organizations, products, receiptUnitAllocations,
  salesInvoiceLines, salesInvoices, salesReceipts, stockLots,
  withTenantTx, type TezAccountDb,
} from '@tezaccount/db';
import { minorToNumber } from '@tezaccount/shared';
import { NotFoundError } from '../../infra/errors.js';
import { canActorViewPublicKhata, type ActorRole } from '../../infra/tenant-context.js';
import { queryDashboardDivisionCashSqlTx } from '../dashboard/dashboard-metrics-sql.helper.js';
import { isCostDerivedClearing } from '../ledger/cost-mask.helper.js';
import { queryPartyBalancesAsOfTx } from '../ledger/party-ledger.query.js';
import { isCostHiddenForActorTx } from '../pdf/pdf-access.helper.js';
import { mapCustomersForKhata } from './khata-customer-mapper.js';
import { queryKhataPartyPageTx, queryOpenUnitsByCustomerTx } from './khata-party-page.query.js';

export async function getKhataOverviewSlim(
  db: TezAccountDb,
  organizationId: string,
  todayIso: string,
  opts: { limit?: number; offset?: number; q?: string; slim?: boolean; customerId?: string; showZero?: boolean },
  actor?: { actorId?: string; actorRole: ActorRole; isOrgAdmin?: boolean; hideCostAndMargin?: boolean; permissions?: Record<string, string[]> }
) {
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
  const offset = Math.max(opts.offset ?? 0, 0);
  const q = (opts.q ?? '').trim();
  const cutoff30 = addDaysIso(todayIso, 30);

  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const hideCost = actor
        ? await isCostHiddenForActorTx(tx, organizationId, actor.actorId, actor.actorRole, actor.permissions, actor.hideCostAndMargin)
        : false;
      const hideTokens = !canActorViewPublicKhata(actor);
      const partyPage = await queryKhataPartyPageTx(tx, { organizationId, q, showZero: opts.showZero ?? false, limit, offset });

      const [
        [org], unitRows, pageCustomerRows, rawClearingRows, unitPlRows,
        unitBilledOpen, cashByUnit, ledgerBalanceByPartyId, [rcpSum], [claimCnt], atRiskRes,
      ] = await Promise.all([
        tx.select().from(organizations).where(eq(organizations.id, organizationId)).limit(1),
        tx.select().from(businessUnits).where(eq(businessUnits.organizationId, organizationId)).orderBy(asc(businessUnits.priorityRank)),
        partyPage.ids.length > 0
          ? tx.select().from(customers).where(and(eq(customers.organizationId, organizationId), inArray(customers.id, partyPage.ids)))
          : Promise.resolve([]),
        tx.select().from(interUnitClearingEntries).where(eq(interUnitClearingEntries.organizationId, organizationId)),
        tx
          .select({
            businessUnitId: journalLines.businessUnitId,
            revenueMinor: sql<string>`COALESCE(SUM(CASE WHEN ${accounts.code} LIKE '41%' THEN ${journalLines.creditBaseMinor} - ${journalLines.debitBaseMinor} ELSE 0 END), 0)::text`,
            cogsMinor: sql<string>`COALESCE(SUM(CASE WHEN ${accounts.code} LIKE '51%' THEN ${journalLines.debitBaseMinor} - ${journalLines.creditBaseMinor} ELSE 0 END), 0)::text`,
          })
          .from(journalLines)
          .innerJoin(journalEntries, eq(journalLines.journalEntryId, journalEntries.id))
          .innerJoin(accounts, eq(journalLines.accountId, accounts.id))
          .where(and(eq(journalLines.organizationId, organizationId), eq(journalEntries.organizationId, organizationId), eq(accounts.organizationId, organizationId), inArray(journalEntries.status, ['posted', 'reversed'])))
          .groupBy(journalLines.businessUnitId),
        tx
          .select({
            businessUnitId: invoiceUnitSlices.businessUnitId,
            billed: sql<string>`COALESCE(SUM(${invoiceUnitSlices.originalAmountMinor}), 0)::text`,
            open: sql<string>`COALESCE(SUM(${invoiceUnitSlices.remainingAmountMinor}), 0)::text`,
          })
          .from(invoiceUnitSlices)
          .innerJoin(salesInvoices, eq(invoiceUnitSlices.documentId, salesInvoices.id))
          .where(and(eq(invoiceUnitSlices.organizationId, organizationId), eq(invoiceUnitSlices.documentType, 'SI'), eq(salesInvoices.organizationId, organizationId), eq(salesInvoices.docType, 'SI'), inArray(salesInvoices.status, ['approved', 'partially_paid', 'paid'])))
          .groupBy(invoiceUnitSlices.businessUnitId),
        queryDashboardDivisionCashSqlTx(tx, organizationId),
        queryPartyBalancesAsOfTx(tx, organizationId, 'customer'),
        tx.select({ total: sql<string>`COALESCE(SUM(${salesReceipts.cashAmountMinor}), 0)::text` }).from(salesReceipts).where(and(eq(salesReceipts.organizationId, organizationId), sql`${salesReceipts.status} <> 'voided'`)),
        tx.select({ cnt: sql<number>`COUNT(*)::int` }).from(claims).where(and(eq(claims.organizationId, organizationId), sql`${claims.claimStatus} <> 'settled'`)),
        tx.execute(sql`
          SELECT COUNT(*)::int AS cnt FROM stock_lots l INNER JOIN warehouses w ON w.id = l.warehouse_id
          WHERE l.organization_id = ${organizationId} AND w.organization_id = ${organizationId}
            AND l.qty_remaining_base > 0 AND w.warehouse_type <> 'quarantine_claim'
            AND ((l.supplier_warranty_until IS NOT NULL AND l.supplier_warranty_until <= ${cutoff30}) OR (l.shelf_expiry_date IS NOT NULL AND l.shelf_expiry_date <= ${cutoff30}))
        `),
      ]);

      if (!org) {
        throw new NotFoundError(`Organization not found: ${organizationId}`);
      }

      const pageOrder = new Map(partyPage.ids.map((id, i) => [id, i]));
      const customerRows = [...pageCustomerRows].sort((a, b) => (pageOrder.get(a.id) ?? 0) - (pageOrder.get(b.id) ?? 0));
      let effectiveCustomers = customerRows;

      if (opts.customerId && !customerRows.some((c) => c.id === opts.customerId)) {
        const [extra] = await tx
          .select()
          .from(customers)
          .where(and(eq(customers.organizationId, organizationId), eq(customers.id, opts.customerId)))
          .limit(1);

        if (extra) {
          effectiveCustomers = [extra, ...customerRows];
        }
      }

      const custIds = effectiveCustomers.map((c) => c.id);
      let detailCustIds = custIds;

      if (opts.slim) {
        detailCustIds = opts.customerId && custIds.includes(opts.customerId) ? [opts.customerId] : [];
      }

      const summaryOnlyIds = opts.slim ? custIds.filter((id) => !detailCustIds.includes(id)) : [];
      const [invoiceRows, receiptRows, claimRows, openByUnitByCust] = await Promise.all([
        detailCustIds.length > 0
          ? tx.select().from(salesInvoices).where(and(eq(salesInvoices.organizationId, organizationId), inArray(salesInvoices.customerId, detailCustIds))).orderBy(asc(salesInvoices.invoiceDate), asc(salesInvoices.createdAt), asc(salesInvoices.id))
          : Promise.resolve([]),
        detailCustIds.length > 0
          ? tx.select().from(salesReceipts).where(and(eq(salesReceipts.organizationId, organizationId), inArray(salesReceipts.customerId, detailCustIds))).orderBy(desc(salesReceipts.createdAt))
          : Promise.resolve([]),
        detailCustIds.length > 0
          ? tx.select().from(claims).where(and(eq(claims.organizationId, organizationId), inArray(claims.customerId, detailCustIds))).orderBy(desc(claims.createdAt))
          : Promise.resolve([]),
        queryOpenUnitsByCustomerTx(tx, organizationId, summaryOnlyIds),
      ]);
      const invIds = invoiceRows.map((i) => i.id);
      const rcpIds = receiptRows.map((r) => r.id);
      const [invoiceLineRows, sliceRows, allocRows] = await Promise.all([
        invIds.length > 0 ? tx.select().from(salesInvoiceLines).where(and(eq(salesInvoiceLines.organizationId, organizationId), inArray(salesInvoiceLines.invoiceId, invIds))) : Promise.resolve([]),
        invIds.length > 0 ? tx.select().from(invoiceUnitSlices).where(and(eq(invoiceUnitSlices.organizationId, organizationId), eq(invoiceUnitSlices.documentType, 'SI'), inArray(invoiceUnitSlices.documentId, invIds))) : Promise.resolve([]),
        rcpIds.length > 0 ? tx.select().from(receiptUnitAllocations).where(and(eq(receiptUnitAllocations.organizationId, organizationId), eq(receiptUnitAllocations.settlementType, 'SR'), inArray(receiptUnitAllocations.settlementId, rcpIds))) : Promise.resolve([]),
      ]);
      const prodIds = [...new Set(invoiceLineRows.map((l) => l.productId))];
      const lotIds = [...new Set(invoiceLineRows.map((l) => l.lotId).filter((x): x is string => Boolean(x)))];
      const [productRows, lotRows] = await Promise.all([
        prodIds.length > 0 ? tx.select().from(products).where(and(eq(products.organizationId, organizationId), inArray(products.id, prodIds))) : Promise.resolve([]),
        lotIds.length > 0 ? tx.select({ id: stockLots.id, lotCode: stockLots.lotCode }).from(stockLots).where(and(eq(stockLots.organizationId, organizationId), inArray(stockLots.id, lotIds))) : Promise.resolve([]),
      ]);

      const clearingRows = hideCost ? rawClearingRows.filter((c) => !isCostDerivedClearing(c)) : rawClearingRows;
      const clearInByUnit = new Map<string, bigint>();
      const clearOutByUnit = new Map<string, bigint>();

      for (const c of clearingRows) {
        if (c.toUnitId) {
          clearInByUnit.set(c.toUnitId, (clearInByUnit.get(c.toUnitId) ?? 0n) + c.amountMinor);
        }

        if (c.fromUnitId) {
          clearOutByUnit.set(c.fromUnitId, (clearOutByUnit.get(c.fromUnitId) ?? 0n) + c.amountMinor);
        }
      }

      const plByUnit = new Map(unitPlRows.filter((r) => Boolean(r.businessUnitId)).map((r) => [r.businessUnitId ?? '', { rev: BigInt(r.revenueMinor), cogs: BigInt(r.cogsMinor) }]));
      const billByUnit = new Map(unitBilledOpen.map((r) => [r.businessUnitId, { billed: BigInt(r.billed), open: BigInt(r.open) }]));
      const unitSummaries = unitRows.map((unit) => {
        const pl = plByUnit.get(unit.id) ?? { rev: 0n, cogs: 0n };
        const bo = billByUnit.get(unit.id) ?? { billed: 0n, open: 0n };

        return {
          id: unit.id, code: unit.code, name: unit.name, colorHex: unit.colorHex, priorityRank: unit.priorityRank,
          totalBilled: minorToNumber(bo.billed), cashCollected: minorToNumber(cashByUnit.get(unit.id) ?? 0n),
          openReceivable: minorToNumber(bo.open),
          interUnitDue: minorToNumber((clearInByUnit.get(unit.id) ?? 0n) - (clearOutByUnit.get(unit.id) ?? 0n)),
          revenue: minorToNumber(pl.rev), cogs: hideCost ? 0 : minorToNumber(pl.cogs),
          grossProfit: hideCost ? 0 : minorToNumber(pl.rev - pl.cogs),
        };
      });

      const mappedCustomers = mapCustomersForKhata({
        customers: effectiveCustomers, units: unitRows, invoices: invoiceRows, invoiceLines: invoiceLineRows,
        slices: sliceRows, receipts: receiptRows, allocations: allocRows, claims: claimRows,
        clearings: clearingRows, products: productRows, lots: lotRows, ledgerBalanceByPartyId,
      }).map((cust) => {
        const unitMap = openByUnitByCust.get(cust.id);

        if (!unitMap) {
          return cust;
        }

        return {
          ...cust,
          openByUnit: unitRows
            .map((unit) => ({
              unitId: unit.id, unitName: unit.name, colorHex: unit.colorHex,
              remaining: minorToNumber(unitMap.get(unit.id) ?? 0n),
            }))
            .filter((item) => item.remaining > 0),
        };
      });

      return {
        totalCustomers: partyPage.total,
        org: {
          id: org.id, name: org.name, baseCurrency: org.baseCurrency, fiscalMode: org.fiscalMode,
          planCode: 'executive', businessUnitLabel: org.businessUnitLabel, trancheDefaultMode: org.trancheDefaultMode,
        },
        today: todayIso,
        summary: {
          youWillGet: minorToNumber(partyPage.balanceMinor),
          cashCollected: minorToNumber(BigInt(rcpSum?.total ?? '0')),
          activeClaims: claimCnt?.cnt ?? 0,
          atRiskLots: (atRiskRes.rows[0] as { cnt?: number } | undefined)?.cnt ?? 0,
        },
        businessUnits: unitSummaries,
        customers: hideTokens ? mappedCustomers.map((c) => ({ ...c, liveKhataToken: '' })) : mappedCustomers,
        products: [],
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}
