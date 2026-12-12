import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { evaluateLotDualClockRisk } from '@tezaccount/accounting-core';
import {
  accounts, businessUnits, claims, customers, interUnitClearingEntries, invoiceUnitSlices,
  journalEntries, journalLines, organizations, products, receiptUnitAllocations,
  salesInvoiceLines, salesInvoices, salesReceipts, stockLots, warehouses,
  withTenantTx, type TezAccountDb,
} from '@tezaccount/db';
import { minorToNumber } from '@tezaccount/shared';
import { NotFoundError } from '../../infra/errors.js';
import { canActorViewPublicKhata, type ActorRole } from '../../infra/tenant-context.js';
import { isCostDerivedClearing } from '../ledger/cost-mask.helper.js';
import { queryPartyBalancesAsOfTx } from '../ledger/party-ledger.query.js';
import { isCostHiddenForActorTx } from '../pdf/pdf-access.helper.js';
import { computeDivisionCashCollectedMap } from '../tranches/division-cash.helper.js';
import { mapCustomersForKhata } from './khata-customer-mapper.js';

export async function getKhataOverview(
  db: TezAccountDb,
  organizationId: string,
  todayIso: string,
  actor?: { actorId?: string; actorRole: ActorRole; isOrgAdmin?: boolean; hideCostAndMargin?: boolean; permissions?: Record<string, string[]> }
) {
  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const hideCost = actor
        ? await isCostHiddenForActorTx(tx, organizationId, actor.actorId, actor.actorRole, actor.permissions, actor.hideCostAndMargin)
        : false;
      const hideTokens = !canActorViewPublicKhata(actor);
      const [
        orgRows, unitRows, customerRows, invoiceRows, invoiceLineRows, sliceRows,
        receiptRows, allocRows, claimRows, rawClearingRows, productRows, lotRows,
        whRows, unitPlRows, ledgerBalanceByPartyId,
      ] = await Promise.all([
        tx.select().from(organizations).where(eq(organizations.id, organizationId)).limit(1),
        tx.select().from(businessUnits).where(eq(businessUnits.organizationId, organizationId)).orderBy(asc(businessUnits.priorityRank)),
        tx.select().from(customers).where(eq(customers.organizationId, organizationId)).orderBy(asc(customers.accountNumber)),
        tx.select().from(salesInvoices).where(eq(salesInvoices.organizationId, organizationId)).orderBy(desc(salesInvoices.createdAt)),
        tx.select().from(salesInvoiceLines).where(eq(salesInvoiceLines.organizationId, organizationId)),
        tx.select().from(invoiceUnitSlices).where(and(eq(invoiceUnitSlices.organizationId, organizationId), eq(invoiceUnitSlices.documentType, 'SI'))),
        tx.select().from(salesReceipts).where(eq(salesReceipts.organizationId, organizationId)).orderBy(desc(salesReceipts.createdAt)),
        tx.select().from(receiptUnitAllocations).where(and(eq(receiptUnitAllocations.organizationId, organizationId), eq(receiptUnitAllocations.settlementType, 'SR'))),
        tx.select().from(claims).where(eq(claims.organizationId, organizationId)).orderBy(desc(claims.createdAt)),
        tx.select().from(interUnitClearingEntries).where(eq(interUnitClearingEntries.organizationId, organizationId)),
        tx.select().from(products).where(eq(products.organizationId, organizationId)).orderBy(asc(products.code)),
        tx.select({
          id: stockLots.id, productId: stockLots.productId, warehouseId: stockLots.warehouseId,
          lotCode: stockLots.lotCode, serialNumber: stockLots.serialNumber, qtyRemainingBase: stockLots.qtyRemainingBase,
          supplierWarrantyUntil: stockLots.supplierWarrantyUntil, shelfExpiryDate: stockLots.shelfExpiryDate,
        }).from(stockLots).where(eq(stockLots.organizationId, organizationId)),
        tx.select({ id: warehouses.id, warehouseType: warehouses.warehouseType }).from(warehouses).where(eq(warehouses.organizationId, organizationId)),
        tx
          .select({
            businessUnitId: journalLines.businessUnitId,
            revenueMinor: sql<string>`COALESCE(SUM(CASE WHEN ${accounts.code} LIKE '41%' THEN ${journalLines.creditBaseMinor} - ${journalLines.debitBaseMinor} ELSE 0 END), 0)::text`,
            cogsMinor: sql<string>`COALESCE(SUM(CASE WHEN ${accounts.code} LIKE '51%' THEN ${journalLines.debitBaseMinor} - ${journalLines.creditBaseMinor} ELSE 0 END), 0)::text`,
          })
          .from(journalLines)
          .innerJoin(journalEntries, eq(journalLines.journalEntryId, journalEntries.id))
          .innerJoin(accounts, eq(journalLines.accountId, accounts.id))
          .where(
            and(
              eq(journalLines.organizationId, organizationId),
              eq(journalEntries.organizationId, organizationId),
              eq(accounts.organizationId, organizationId),
              inArray(journalEntries.status, ['posted', 'reversed'])
            )
          )
          .groupBy(journalLines.businessUnitId),
        queryPartyBalancesAsOfTx(tx, organizationId, 'customer'),
      ]);

      const org = orgRows[0];

      if (!org) {
        throw new NotFoundError(`Organization not found: ${organizationId}`);
      }

      const clearingRows = hideCost ? rawClearingRows.filter((c) => !isCostDerivedClearing(c)) : rawClearingRows;
      const activeInvIds = new Set(invoiceRows.filter((i) => i.docType === 'SI' && i.status !== 'voided' && i.status !== 'draft').map((i) => i.id));
      const cashByUnit = computeDivisionCashCollectedMap(receiptRows, allocRows);
      const billedByUnit = new Map<string, bigint>();
      const openByUnit = new Map<string, bigint>();

      for (const s of sliceRows) {
        if (!activeInvIds.has(s.documentId)) {
          continue;
        }

        billedByUnit.set(s.businessUnitId, (billedByUnit.get(s.businessUnitId) ?? 0n) + s.originalAmountMinor);
        openByUnit.set(s.businessUnitId, (openByUnit.get(s.businessUnitId) ?? 0n) + s.remainingAmountMinor);
      }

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

      const plByUnit = new Map<string, { rev: bigint; cogs: bigint }>();

      for (const row of unitPlRows) {
        if (row.businessUnitId) {
          plByUnit.set(row.businessUnitId, { rev: BigInt(row.revenueMinor), cogs: BigInt(row.cogsMinor) });
        }
      }

      const unitSummaries = unitRows.map((unit) => {
        const pl = plByUnit.get(unit.id) ?? { rev: 0n, cogs: 0n };

        return {
          id: unit.id, code: unit.code, name: unit.name, colorHex: unit.colorHex, priorityRank: unit.priorityRank,
          totalBilled: minorToNumber(billedByUnit.get(unit.id) ?? 0n),
          cashCollected: minorToNumber(cashByUnit.get(unit.id) ?? 0n),
          openReceivable: minorToNumber(openByUnit.get(unit.id) ?? 0n),
          interUnitDue: minorToNumber((clearInByUnit.get(unit.id) ?? 0n) - (clearOutByUnit.get(unit.id) ?? 0n)),
          revenue: minorToNumber(pl.rev),
          cogs: hideCost ? 0 : minorToNumber(pl.cogs),
          grossProfit: hideCost ? 0 : minorToNumber(pl.rev - pl.cogs),
        };
      });

      const mappedCustomers = mapCustomersForKhata({
        customers: customerRows, units: unitRows, invoices: invoiceRows, invoiceLines: invoiceLineRows,
        slices: sliceRows, receipts: receiptRows, allocations: allocRows, claims: claimRows,
        clearings: clearingRows, products: productRows, lots: lotRows, ledgerBalanceByPartyId,
      });

      const whTypeById = new Map(whRows.map((w) => [w.id, w.warehouseType]));
      const activeLotsByProd = new Map<string, typeof lotRows>();

      for (const lot of lotRows) {
        if (Number(lot.qtyRemainingBase) <= 0 || whTypeById.get(lot.warehouseId) === 'quarantine_claim') {
          continue;
        }

        const list = activeLotsByProd.get(lot.productId);

        if (list) {
          list.push(lot);
        } else {
          activeLotsByProd.set(lot.productId, [lot]);
        }
      }

      let atRiskLots = 0;
      const mappedProducts = productRows.map((product) => {
        const prodLots = (activeLotsByProd.get(product.id) ?? []).map((lot) => {
          const risk = evaluateLotDualClockRisk(todayIso, {
            qtyRemaining: Number(lot.qtyRemainingBase),
            warehouseType: whTypeById.get(lot.warehouseId),
            shelfExpiryDate: lot.shelfExpiryDate,
            supplierWarrantyUntil: lot.supplierWarrantyUntil,
          });

          if (risk.isAtRisk) {
            atRiskLots += 1;
          }

          return {
            id: lot.id, lotCode: lot.lotCode, serialNumber: lot.serialNumber, qtyRemaining: Number(lot.qtyRemainingBase),
            supplierWarrantyUntil: lot.supplierWarrantyUntil, shelfExpiryDate: lot.shelfExpiryDate,
            severity: risk.severity, daysRemaining: risk.minDaysRemaining,
          };
        });

        return {
          id: product.id, code: product.code, name: product.name,
          businessUnitId: product.defaultBusinessUnitId ?? '',
          salePrice: minorToNumber(product.salePriceMinor),
          purchaseCost: hideCost ? 0 : minorToNumber(product.purchaseCostMinor),
          stockOnHand: prodLots.reduce((sum, lot) => sum + lot.qtyRemaining, 0),
          warrantyCapPolicy: product.warrantyCapPolicy,
          defaultCustomerWarrantyDays: product.defaultCustomerWarrantyDays,
          defaultSupplierWarrantyDays: product.defaultSupplierWarrantyDays,
          lots: prodLots,
        };
      });

      const youWillGet = mappedCustomers.reduce((sum, cust) => sum + cust.openReceivable, 0);
      const cashCollected = receiptRows.filter((rec) => rec.status !== 'voided').reduce((sum, rec) => sum + minorToNumber(rec.cashAmountMinor), 0);
      const activeClaims = claimRows.filter((c) => c.claimStatus !== 'settled').length;

      return {
        org: {
          id: org.id, name: org.name, baseCurrency: org.baseCurrency, fiscalMode: org.fiscalMode,
          planCode: 'executive', businessUnitLabel: org.businessUnitLabel, trancheDefaultMode: org.trancheDefaultMode,
        },
        today: todayIso,
        summary: { youWillGet, cashCollected, activeClaims, atRiskLots },
        businessUnits: unitSummaries,
        customers: hideTokens ? mappedCustomers.map((c) => ({ ...c, liveKhataToken: '' })) : mappedCustomers,
        products: mappedProducts,
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}
