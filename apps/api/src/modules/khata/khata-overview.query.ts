import { asc, desc, eq } from 'drizzle-orm';
import { classifyShelfDeadline } from '@tallymatic/accounting-core';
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
  withTenantTx,
  type TallymaticDb,
} from '@tallymatic/db';
import { minorToNumber } from '@tallymatic/shared';
import { NotFoundError } from '../../infra/errors.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';
import { mapCustomersForKhata } from './khata-customer-mapper.js';

export async function getKhataOverview(
  db: TallymaticDb,
  organizationId: string,
  todayIso: string
) {
  return withTenantTx(db, organizationId, async (tx) => {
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
    const clearingRows = await tx.select().from(interUnitClearingEntries);
    const productRows = await tx.select().from(products).orderBy(asc(products.code));
    const lotRows = await tx.select().from(stockLots);
    const acctRows = await tx.select().from(accounts);
    const jLineRows = await tx.select().from(journalLines);

    const org = orgRows[0];

    if (!org) {
      throw new NotFoundError(`Organization not found: ${organizationId}`);
    }

    const codeByAccountId = new Map(acctRows.map((a) => [a.id, a.code]));
    const customerAdvanceByPartyId = new Map<string, bigint>();

    for (const line of jLineRows) {
      const code = codeByAccountId.get(line.accountId);

      if (code === NOMINAL_CODES.CUSTOMER_ADVANCE && line.partyType === 'customer' && line.partyId) {
        customerAdvanceByPartyId.set(
          line.partyId,
          (customerAdvanceByPartyId.get(line.partyId) ?? 0n) + line.creditBaseMinor - line.debitBaseMinor
        );
      }
    }

    const unitSummaries = unitRows.map((unit) => {
      const unitSlices = sliceRows.filter((s) => s.businessUnitId === unit.id);
      const totalBilledMinor = unitSlices.reduce((s, r) => s + r.originalAmountMinor, 0n);
      const cashCollectedMinor = allocRows
        .filter((a) => a.businessUnitId === unit.id)
        .reduce((s, a) => s + a.allocatedAmountMinor, 0n);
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
        cogs: minorToNumber(cogsMinor),
        grossProfit: minorToNumber(revenueMinor - cogsMinor),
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
      customerAdvanceByPartyId,
    });

    let atRiskLots = 0;
    const mappedProducts = productRows.map((product) => {
      const prodLots = lotRows
        .filter((lot) => lot.productId === product.id && Number(lot.qtyRemainingBase) > 0)
        .map((lot) => {
          const clock = classifyShelfDeadline(todayIso, lot.supplierWarrantyUntil ?? lot.shelfExpiryDate);

          if (clock.severity === 'expired' || clock.severity === 'critical_7d' || clock.severity === 'warning_15d') {
            atRiskLots += 1;
          }

          return {
            id: lot.id,
            lotCode: lot.lotCode,
            qtyRemaining: Number(lot.qtyRemainingBase),
            supplierWarrantyUntil: lot.supplierWarrantyUntil,
            shelfExpiryDate: lot.shelfExpiryDate,
            severity: clock.severity,
            daysRemaining: clock.daysRemaining,
          };
        });

      return {
        id: product.id,
        code: product.code,
        name: product.name,
        businessUnitId: product.defaultBusinessUnitId ?? '',
        salePrice: minorToNumber(product.salePriceMinor),
        purchaseCost: minorToNumber(product.purchaseCostMinor),
        stockOnHand: prodLots.reduce((sum, lot) => sum + lot.qtyRemaining, 0),
        warrantyCapPolicy: product.warrantyCapPolicy,
        defaultCustomerWarrantyDays: product.defaultCustomerWarrantyDays,
        defaultSupplierWarrantyDays: product.defaultSupplierWarrantyDays,
        lots: prodLots,
      };
    });

    const youWillGet = mappedCustomers.reduce((sum, cust) => sum + cust.openReceivable, 0);
    const cashCollected = receiptRows.reduce((sum, rec) => sum + minorToNumber(rec.cashAmountMinor), 0);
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
      customers: mappedCustomers,
      products: mappedProducts,
    };
  });
}
