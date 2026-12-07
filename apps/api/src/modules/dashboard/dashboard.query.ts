import { and, asc, eq } from 'drizzle-orm';
import {
  computeAgingBuckets,
  computeProfitAndLoss,
  computeTrialBalance,
  evaluateLotDualClockRisk,
  type LedgerAccount,
} from '@tallymatic/accounting-core';
import {
  accounts, businessUnits, claims, customers, inventoryCostLayers, invoiceUnitSlices,
  journalEntries, journalLines, organizations, postDatedCheques, products,
  receiptUnitAllocations, salesInvoices, salesOrders, salesReceipts, stockLots,
  supplierBills, suppliers, warehouses, withTenantTx, type TallymaticDb,
} from '@tallymatic/db';
import { minorToNumber, type AccountCategory } from '@tallymatic/shared';
import { todayIsoDate } from '../../infra/tenant-context.js';
import { assembleJournalEntries } from '../ledger/accounting-rows.helper.js';
import { maskJournalEntriesForCost } from '../ledger/cost-mask.helper.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';
import { canActorViewBankDetails, isCostHiddenForActorTx, type CostActorContext } from '../pdf/pdf-access.helper.js';
import { computeDivisionCashCollectedMap } from '../tranches/division-cash.helper.js';
import {
  aggregateTopParties,
  buildAgingChartBreakdown,
  buildMonthlyCashFlowSeries,
  computeDashboardPeriodRange,
  computeStockHealthSummary,
  type DashboardPeriod,
} from './dashboard-series.helper.js';

export async function getExecutiveDashboard(
  db: TallymaticDb,
  organizationId: string,
  roleView = 'executive',
  period: DashboardPeriod = 'fy',
  monthsCount = 12,
  actor?: CostActorContext
) {
  return withTenantTx(db, organizationId, async (tx) => {
    const today = todayIsoDate();
    const hideCost = actor
      ? await isCostHiddenForActorTx(tx, organizationId, actor.actorId, actor.actorRole, actor.permissions, actor.hideCostAndMargin)
      : false;
    const canViewBanks = canActorViewBankDetails(actor);
    const [
      [org], acctRows, entryRows, lineRows, invRows, billRows, custRows, suppRows,
      pdcRows, layerRows, lotRows, unitRows, sliceRows, prodRows, orderRows, claimRows, whRows, rcpRows, allocRows,
    ] = await Promise.all([
      tx.select().from(organizations).where(eq(organizations.id, organizationId)).limit(1),
      tx.select().from(accounts).where(eq(accounts.organizationId, organizationId)).orderBy(asc(accounts.code)),
      tx.select().from(journalEntries).where(eq(journalEntries.organizationId, organizationId)),
      tx.select().from(journalLines).where(eq(journalLines.organizationId, organizationId)),
      tx.select().from(salesInvoices).where(eq(salesInvoices.organizationId, organizationId)),
      tx.select().from(supplierBills).where(eq(supplierBills.organizationId, organizationId)),
      tx.select().from(customers).where(eq(customers.organizationId, organizationId)),
      tx.select().from(suppliers).where(eq(suppliers.organizationId, organizationId)),
      tx.select().from(postDatedCheques).where(eq(postDatedCheques.organizationId, organizationId)),
      tx.select().from(inventoryCostLayers).where(eq(inventoryCostLayers.organizationId, organizationId)),
      tx.select().from(stockLots).where(eq(stockLots.organizationId, organizationId)),
      tx.select().from(businessUnits).where(eq(businessUnits.organizationId, organizationId)).orderBy(asc(businessUnits.priorityRank)),
      tx.select().from(invoiceUnitSlices).where(and(eq(invoiceUnitSlices.organizationId, organizationId), eq(invoiceUnitSlices.documentType, 'SI'))),
      tx.select().from(products).where(eq(products.organizationId, organizationId)),
      tx.select().from(salesOrders).where(eq(salesOrders.organizationId, organizationId)),
      tx.select().from(claims).where(eq(claims.organizationId, organizationId)),
      tx.select().from(warehouses).where(eq(warehouses.organizationId, organizationId)),
      tx.select({ id: salesReceipts.id, status: salesReceipts.status, whtAmountMinor: salesReceipts.whtAmountMinor }).from(salesReceipts).where(eq(salesReceipts.organizationId, organizationId)),
      tx.select().from(receiptUnitAllocations).where(and(eq(receiptUnitAllocations.organizationId, organizationId), eq(receiptUnitAllocations.settlementType, 'SR'))),
    ]);

    const codeById = new Map(acctRows.map((a) => [a.id, a.code]));
    const catalog = new Map<string, LedgerAccount>(
      acctRows.map((a) => [a.code, { code: a.code, name: a.name, category: a.category as AccountCategory }])
    );
    const entries = assembleJournalEntries(entryRows, lineRows, codeById);
    const visibleEntries = hideCost ? maskJournalEntriesForCost(entries) : entries;
    const reversalIds = new Set(entryRows.filter((e) => Boolean(e.reversalOfEntryId) || (e.voucherType === 'JN' && /^opening\b/i.test(e.memo ?? ''))).map((e) => e.id));
    const tb = computeTrialBalance(visibleEntries, catalog);
    const periodRange = computeDashboardPeriodRange(today, period);
    const pnlRange = period === 'all' ? undefined : periodRange;
    const periodPnl = computeProfitAndLoss(visibleEntries, catalog, pnlRange);
    const isPostedOpen = (st: string) => st === 'approved' || st === 'partially_paid';
    const activeSiIds = new Set(invRows.filter((i) => i.docType === 'SI' && (isPostedOpen(i.status) || i.status === 'paid')).map((i) => i.id));
    const cashByUnit = computeDivisionCashCollectedMap(rcpRows, allocRows);
    const openSales = invRows.filter((i) => i.docType === 'SI' && isPostedOpen(i.status) && i.balanceDueMinor > 0n);
    const openBills = billRows.filter((b) => b.docType === 'VI' && isPostedOpen(b.status) && b.balanceDueMinor > 0n);
    const arBuckets = computeAgingBuckets(openSales.map((i) => ({ dueDate: i.dueDate, balanceMinor: i.balanceDueMinor })), today);
    const apBuckets = computeAgingBuckets(openBills.map((b) => ({ dueDate: b.dueDate, balanceMinor: b.balanceDueMinor })), today);

    const tbByCode = new Map(tb.rows.map((r) => [r.accountCode, r.netDebitMinor - r.netCreditMinor]));
    const activeBanks = acctRows.filter((a) => a.isBankOrCash && a.status === 'active');
    const bankBalances = activeBanks.map((a) => ({ code: a.code, name: a.name, balance: minorToNumber(tbByCode.get(a.code) ?? 0n) }));
    const totalCashAndBankMinor = activeBanks.reduce((acc, a) => acc + (tbByCode.get(a.code) ?? 0n), 0n);

    const quarantineWhIds = new Set(whRows.filter((w) => w.warehouseType === 'quarantine_claim').map((w) => w.id));
    const sellableLayers = layerRows.filter((l) => !quarantineWhIds.has(l.warehouseId) && Number(l.qtyRemainingBase) > 0);
    const stockValuationMinor = sellableLayers.reduce((acc, l) => {
      if (l.remainingCostMinor !== null && l.remainingCostMinor !== undefined) {
        return acc + l.remainingCostMinor;
      }

      return acc + (BigInt(Math.round(Number(l.qtyRemainingBase) * 10_000)) * (l.unitCostMinor + l.landedCostPerUnitMinor) + 5000n) / 10_000n;
    }, 0n);

    const whTypeById = new Map(whRows.map((w) => [w.id, w.warehouseType]));
    let atRiskLots = 0;

    for (const lot of lotRows) {
      const risk = evaluateLotDualClockRisk(today, {
        qtyRemaining: Number(lot.qtyRemainingBase),
        warehouseType: whTypeById.get(lot.warehouseId),
        shelfExpiryDate: lot.shelfExpiryDate,
        supplierWarrantyUntil: lot.supplierWarrantyUntil,
      });

      if (risk.isAtRisk) {
        atRiskLots += 1;
      }
    }

    const qtyByProd = new Map<string, number>();

    for (const layer of sellableLayers) {
      qtyByProd.set(layer.productId, (qtyByProd.get(layer.productId) ?? 0) + Number(layer.qtyRemainingBase));
    }

    const stockHealth = computeStockHealthSummary(prodRows, qtyByProd);
    const pendingPdcs = pdcRows.filter((p) => p.status === 'received' || p.status === 'presented');
    const pdcrMinor = pendingPdcs.filter((p) => p.direction === 'PDCR').reduce((acc, p) => acc + p.amountMinor, 0n);
    const pdcpMinor = pendingPdcs.filter((p) => p.direction === 'PDCP').reduce((acc, p) => acc + p.amountMinor, 0n);
    const custById = new Map(custRows.map((c) => [c.id, c.businessName]));
    const suppById = new Map(suppRows.map((s) => [s.id, s.businessName]));
    const cmpDesc = (a: bigint, b: bigint): number => (b > a ? 1 : Number(b < a) * -1);

    return {
      today,
      roleView,
      period,
      periodRange,
      orgName: org?.name ?? 'Tallymatic ERP',
      baseCurrency: org?.baseCurrency ?? 'PKR',
      fiscalMode: org?.fiscalMode ?? 'off',
      kpis: {
        cashAndBank: canViewBanks ? minorToNumber(totalCashAndBankMinor) : 0,
        receivablesOpen: minorToNumber(arBuckets.totalMinor),
        netDebtorsGl: minorToNumber(tbByCode.get(NOMINAL_CODES.DEBTORS) ?? 0n),
        payablesOpenBills: hideCost ? 0 : minorToNumber(apBuckets.totalMinor),
        netCreditorsGl: hideCost ? 0 : minorToNumber(-(tbByCode.get(NOMINAL_CODES.TRADE_CREDITORS) ?? 0n)),
        stockValuation: hideCost ? 0 : minorToNumber(stockValuationMinor),
        revenue: minorToNumber(periodPnl.revenueMinor),
        expenses: hideCost ? 0 : minorToNumber(periodPnl.costOfSalesMinor + periodPnl.operatingExpensesMinor),
        netProfit: hideCost ? 0 : minorToNumber(periodPnl.netProfitMinor),
        trialBalanceBalanced: tb.isBalanced,
        trialBalanceTotal: minorToNumber(tb.totalClosingDebitMinor),
        atRiskLots,
        lowStockCount: stockHealth.lowStock,
        pendingPdcr: canViewBanks ? minorToNumber(pdcrMinor) : 0,
        pendingPdcp: hideCost || !canViewBanks ? 0 : minorToNumber(pdcpMinor),
        openOrdersCount: orderRows.filter((o) => o.status !== 'completed' && o.status !== 'cancelled').length,
        openClaimsCount: claimRows.filter((c) => c.claimStatus !== 'settled' && c.claimStatus !== 'rejected').length,
      },
      stockHealth,
      cashFlowSeries: canViewBanks
        ? buildMonthlyCashFlowSeries({
            todayIso: today,
            monthsCount,
            entries: visibleEntries,
            bankAccountCodes: new Set(activeBanks.map((b) => b.code)),
            excludedEntryIds: reversalIds,
          })
        : [],
      agingChart: {
        receivables: buildAgingChartBreakdown(openSales.map((i) => ({ dueDate: i.dueDate, balanceMinor: i.balanceDueMinor })), today),
        payables: hideCost ? [] : buildAgingChartBreakdown(openBills.map((b) => ({ dueDate: b.dueDate, balanceMinor: b.balanceDueMinor })), today),
      },
      aging: {
        receivables: {
          current: minorToNumber(arBuckets.currentMinor), d1To30: minorToNumber(arBuckets.d1To30Minor),
          d31To60: minorToNumber(arBuckets.d31To60Minor), d61To90: minorToNumber(arBuckets.d61To90Minor),
          d90Plus: minorToNumber(arBuckets.d90PlusMinor), total: minorToNumber(arBuckets.totalMinor),
        },
        payables: hideCost
          ? { current: 0, d1To30: 0, d31To60: 0, d61To90: 0, d90Plus: 0, total: 0 }
          : {
              current: minorToNumber(apBuckets.currentMinor), d1To30: minorToNumber(apBuckets.d1To30Minor),
              d31To60: minorToNumber(apBuckets.d31To60Minor), d61To90: minorToNumber(apBuckets.d61To90Minor),
              d90Plus: minorToNumber(apBuckets.d90PlusMinor), total: minorToNumber(apBuckets.totalMinor),
            },
      },
      bankBalances: canViewBanks ? bankBalances : [],
      unitSummary: unitRows.map((u) => {
        const slices = sliceRows.filter((s) => s.businessUnitId === u.id && activeSiIds.has(s.documentId));

        return {
          id: u.id, code: u.code, name: u.name,
          collected: minorToNumber(cashByUnit.get(u.id) ?? 0n),
          receivable: minorToNumber(slices.reduce((a, s) => a + s.remainingAmountMinor, 0n)),
        };
      }),
      topCustomers: aggregateTopParties(openSales.map((i) => ({ partyId: i.customerId, balanceMinor: i.balanceDueMinor })), custById, 20),
      topSuppliers: hideCost ? [] : aggregateTopParties(openBills.map((b) => ({ partyId: b.supplierId, balanceMinor: b.balanceDueMinor })), suppById, 10),
      topOverdueDebtors: openSales.sort((a, b) => cmpDesc(a.balanceDueMinor, b.balanceDueMinor)).slice(0, 5)
        .map((i) => ({ invoiceNumber: i.invoiceNumber, customerName: custById.get(i.customerId) ?? 'Customer', dueDate: i.dueDate, balanceDue: minorToNumber(i.balanceDueMinor) })),
      topOpenBills: hideCost ? [] : openBills.sort((a, b) => cmpDesc(a.balanceDueMinor, b.balanceDueMinor)).slice(0, 5)
        .map((b) => ({ billNumber: b.billNumber, supplierName: suppById.get(b.supplierId) ?? 'Supplier', dueDate: b.dueDate, balanceDue: minorToNumber(b.balanceDueMinor) })),
    };
  });
}
