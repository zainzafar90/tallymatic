import { asc, desc, eq } from 'drizzle-orm';
import { evaluateLotDualClockRisk } from '@tallymatic/accounting-core';
import {
  accounts,
  businessUnits,
  claims,
  customers,
  interUnitClearingEntries,
  invoiceUnitSlices,
  journalLines,
  organizations,
  products,
  receiptUnitAllocations,
  salesInvoiceLines,
  salesInvoices,
  salesReceipts,
  stockLots,
  warehouses,
  withTenantTx,
  type TallymaticDb,
} from '@tallymatic/db';
import { minorToNumber } from '@tallymatic/shared';
import { NotFoundError } from '../../infra/errors.js';
import type { ActorRole } from '../../infra/tenant-context.js';
import { isCostDerivedClearing } from '../ledger/cost-mask.helper.js';
import { queryPartyBalancesAsOfTx } from '../ledger/party-ledger.query.js';
import { isCostHiddenForActorTx } from '../pdf/pdf-access.helper.js';
import { computeDivisionCashCollectedMap } from '../tranches/division-cash.helper.js';
import { mapCustomersForKhata } from './khata-customer-mapper.js';

export async function getKhataOverview(
  db: TallymaticDb,
  organizationId: string,
  todayIso: string,
  actor?: { actorId?: string; actorRole: ActorRole; hideCostAndMargin?: boolean; permissions?: Record<string, string[]> }
) {
  return withTenantTx(db, organizationId, async (tx) => {
    const hideCost = actor
      ? await isCostHiddenForActorTx(tx, organizationId, actor.actorId, actor.actorRole, actor.permissions, actor.hideCostAndMargin)
      : false;
    const hideTokens = actor?.actorRole === 'viewer';
    const orgRows = await tx.select().from(organizations).where(eq(organizations.id, organizationId));
    const unitRows = await tx.select().from(businessUnits).orderBy(asc(businessUnits.priorityRank));
    const customerRows = await tx.select().from(customers).orderBy(asc(customers.accountNumber));
    const invoiceRows = await tx.select().from(salesInvoices).orderBy(desc(salesInvoices.createdAt));
    const invoiceLineRows = await tx.select().from(salesInvoiceLines);
    const sliceRows = await tx
      .select()
      .from(invoiceUnitSlices)
      .where(eq(invoiceUnitSlices.documentType, 'SI'));
    const receiptRows = await tx.select().from(salesReceipts).orderBy(desc(salesReceipts.createdAt));
    const allocRows = await tx
      .select()
      .from(receiptUnitAllocations)
      .where(eq(receiptUnitAllocations.settlementType, 'SR'));
    const claimRows = await tx.select().from(claims).orderBy(desc(claims.createdAt));
    const rawClearingRows = await tx.select().from(interUnitClearingEntries);
    const clearingRows = hideCost ? rawClearingRows.filter((c) => !isCostDerivedClearing(c)) : rawClearingRows;
    const productRows = await tx.select().from(products).orderBy(asc(products.code));
    const lotRows = await tx.select().from(stockLots);
    const whRows = await tx.select().from(warehouses);
    const acctRows = await tx.select().from(accounts);
    const jLineRows = await tx.select().from(journalLines);

    const org = orgRows[0];

    if (!org) {
      throw new NotFoundError(`Organization not found: ${organizationId}`);
    }

    const codeByAccountId = new Map(acctRows.map((a) => [a.id, a.code]));
    const ledgerBalanceByPartyId = await queryPartyBalancesAsOfTx(tx, organizationId, 'customer');

    const activeInvIds = new Set(invoiceRows.filter((i) => i.docType === 'SI' && i.status !== 'voided' && i.status !== 'draft').map((i) => i.id));
    const cashByUnit = computeDivisionCashCollectedMap(receiptRows, allocRows);

    const unitSummaries = unitRows.map((unit) => {
      const unitSlices = sliceRows.filter((s) => s.businessUnitId === unit.id && activeInvIds.has(s.documentId));
      const totalBilledMinor = unitSlices.reduce((s, r) => s + r.originalAmountMinor, 0n);
      const cashCollectedMinor = cashByUnit.get(unit.id) ?? 0n;
      const openReceivableMinor = unitSlices.reduce((s, r) => s + r.remainingAmountMinor, 0n);

      const clearingIn = clearingRows
        .filter((c) => c.toUnitId === unit.id)
        .reduce((s, c) => s + c.amountMinor, 0n);
      const clearingOut = clearingRows
        .filter((c) => c.fromUnitId === unit.id)
        .reduce((s, c) => s + c.amountMinor, 0n);

      let revenueMinor = 0n;
      let cogsMinor = 0n;

      for (const line of jLineRows) {
        if (line.businessUnitId !== unit.id) {
          continue;
        }

        const code = codeByAccountId.get(line.accountId) ?? '';

        if (code.startsWith('41')) {
          revenueMinor += line.creditBaseMinor - line.debitBaseMinor;
        }

        if (code.startsWith('51')) {
          cogsMinor += line.debitBaseMinor - line.creditBaseMinor;
        }
      }

      return {
        id: unit.id,
        code: unit.code,
        name: unit.name,
        colorHex: unit.colorHex,
        priorityRank: unit.priorityRank,
        totalBilled: minorToNumber(totalBilledMinor),
        cashCollected: minorToNumber(cashCollectedMinor),
        openReceivable: minorToNumber(openReceivableMinor),
        interUnitDue: minorToNumber(clearingIn - clearingOut),
        revenue: minorToNumber(revenueMinor),
        cogs: hideCost ? 0 : minorToNumber(cogsMinor),
        grossProfit: hideCost ? 0 : minorToNumber(revenueMinor - cogsMinor),
      };
    });

    const mappedCustomers = mapCustomersForKhata({
      customers: customerRows,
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

    const whTypeById = new Map(whRows.map((w) => [w.id, w.warehouseType]));
    let atRiskLots = 0;
    const mappedProducts = productRows.map((product) => {
      const prodLots = lotRows
        .filter((lot) => lot.productId === product.id && Number(lot.qtyRemainingBase) > 0 && whTypeById.get(lot.warehouseId) !== 'quarantine_claim')
        .map((lot) => {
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
            id: lot.id,
            lotCode: lot.lotCode,
            qtyRemaining: Number(lot.qtyRemainingBase),
            supplierWarrantyUntil: lot.supplierWarrantyUntil,
            shelfExpiryDate: lot.shelfExpiryDate,
            severity: risk.severity,
            daysRemaining: risk.minDaysRemaining,
          };
        });

      return {
        id: product.id,
        code: product.code,
        name: product.name,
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
    const cashCollected = receiptRows
      .filter((rec) => rec.status !== 'voided')
      .reduce((sum, rec) => sum + minorToNumber(rec.cashAmountMinor), 0);
    const activeClaims = claimRows.filter((c) => c.claimStatus !== 'settled').length;

    return {
      org: {
        id: org.id,
        name: org.name,
        baseCurrency: org.baseCurrency,
        fiscalMode: org.fiscalMode,
        planCode: 'executive',
        businessUnitLabel: org.businessUnitLabel,
        trancheDefaultMode: org.trancheDefaultMode,
      },
      today: todayIso,
      summary: { youWillGet, cashCollected, activeClaims, atRiskLots },
      businessUnits: unitSummaries,
      customers: hideTokens ? mappedCustomers.map((c) => ({ ...c, liveKhataToken: '' })) : mappedCustomers,
      products: mappedProducts,
    };
  });
}
