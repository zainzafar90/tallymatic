import { and, asc, eq, gt, inArray, ne, sql } from 'drizzle-orm';
import { computeAgingBuckets, evaluateLotDualClockRisk } from '@tallymatic/accounting-core';
import {
  accounts, businessUnits, customers, inventoryCostLayers, organizations,
  postDatedCheques, products, receiptUnitAllocations, salesInvoices,
  salesReceipts, stockLots, supplierBills, suppliers, warehouses,
  withTenantTx, type TallymaticDb,
} from '@tallymatic/db';
import { minorToNumber } from '@tallymatic/shared';
import { todayIsoDate } from '../../infra/tenant-context.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';
import { canActorViewBankDetails, isCostHiddenForActorTx, type CostActorContext } from '../pdf/pdf-access.helper.js';
import { computeDivisionCashCollectedMap } from '../tranches/division-cash.helper.js';
import {
  aggregateTopParties,
  buildAgingChartBreakdown,
  computeDashboardPeriodRange,
  computeStockHealthSummary,
  type DashboardPeriod,
} from './dashboard-series.helper.js';
import {
  loadDashboardLedgerTx,
  queryDashboardCountsSqlTx,
  queryDashboardUnitReceivablesSqlTx,
} from './dashboard-sql.helper.js';

export async function getExecutiveDashboard(
  db: TallymaticDb,
  organizationId: string,
  roleView = 'executive',
  period: DashboardPeriod = 'fy',
  monthsCount = 12,
  actor?: CostActorContext
) {
  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const today = todayIsoDate();
      const hideCost = actor
        ? await isCostHiddenForActorTx(tx, organizationId, actor.actorId, actor.actorRole, actor.permissions, actor.hideCostAndMargin)
        : false;
      const canViewBanks = canActorViewBankDetails(actor);
      const periodRange = computeDashboardPeriodRange(today, period);
      const acctRows = await tx
        .select({
          id: accounts.id, code: accounts.code, name: accounts.name,
          category: accounts.category, isBankOrCash: accounts.isBankOrCash, status: accounts.status,
        })
        .from(accounts)
        .where(eq(accounts.organizationId, organizationId))
        .orderBy(asc(accounts.code));

      const [
        [org], ledger, openSales, openBills, custRows, suppRows,
        pendingPdcs, activeLayers, activeLots, unitRows, unitReceivables,
        prodRows, counts, whRows, rcpRows, allocRows,
      ] = await Promise.all([
        tx.select({ name: organizations.name, baseCurrency: organizations.baseCurrency, fiscalMode: organizations.fiscalMode }).from(organizations).where(eq(organizations.id, organizationId)).limit(1),
        loadDashboardLedgerTx(tx, { organizationId, acctRows, today, period, periodRange, monthsCount, hideCost, canViewBanks }),
        tx
          .select({ id: salesInvoices.id, invoiceNumber: salesInvoices.invoiceNumber, customerId: salesInvoices.customerId, dueDate: salesInvoices.dueDate, balanceDueMinor: salesInvoices.balanceDueMinor })
          .from(salesInvoices)
          .where(and(eq(salesInvoices.organizationId, organizationId), eq(salesInvoices.docType, 'SI'), inArray(salesInvoices.status, ['approved', 'partially_paid']), gt(salesInvoices.balanceDueMinor, 0n))),
        hideCost
          ? Promise.resolve([])
          : tx
              .select({ id: supplierBills.id, billNumber: supplierBills.billNumber, supplierId: supplierBills.supplierId, dueDate: supplierBills.dueDate, balanceDueMinor: supplierBills.balanceDueMinor })
              .from(supplierBills)
              .where(and(eq(supplierBills.organizationId, organizationId), eq(supplierBills.docType, 'VI'), inArray(supplierBills.status, ['approved', 'partially_paid']), gt(supplierBills.balanceDueMinor, 0n))),
        tx.select({ id: customers.id, businessName: customers.businessName }).from(customers).where(eq(customers.organizationId, organizationId)),
        hideCost ? Promise.resolve([]) : tx.select({ id: suppliers.id, businessName: suppliers.businessName }).from(suppliers).where(eq(suppliers.organizationId, organizationId)),
        canViewBanks
          ? tx.select({ direction: postDatedCheques.direction, amountMinor: postDatedCheques.amountMinor }).from(postDatedCheques).where(and(eq(postDatedCheques.organizationId, organizationId), inArray(postDatedCheques.status, ['received', 'presented'])))
          : Promise.resolve([]),
        tx
          .select({ productId: inventoryCostLayers.productId, warehouseId: inventoryCostLayers.warehouseId, qtyRemainingBase: inventoryCostLayers.qtyRemainingBase, unitCostMinor: inventoryCostLayers.unitCostMinor, landedCostPerUnitMinor: inventoryCostLayers.landedCostPerUnitMinor, remainingCostMinor: inventoryCostLayers.remainingCostMinor })
          .from(inventoryCostLayers)
          .where(and(eq(inventoryCostLayers.organizationId, organizationId), sql`${inventoryCostLayers.qtyRemainingBase} > 0`)),
        tx
          .select({ warehouseId: stockLots.warehouseId, qtyRemainingBase: stockLots.qtyRemainingBase, shelfExpiryDate: stockLots.shelfExpiryDate, supplierWarrantyUntil: stockLots.supplierWarrantyUntil })
          .from(stockLots)
          .where(and(eq(stockLots.organizationId, organizationId), sql`${stockLots.qtyRemainingBase} > 0`)),
        tx.select({ id: businessUnits.id, code: businessUnits.code, name: businessUnits.name }).from(businessUnits).where(eq(businessUnits.organizationId, organizationId)).orderBy(asc(businessUnits.priorityRank)),
        queryDashboardUnitReceivablesSqlTx(tx, organizationId),
        tx.select({ id: products.id, productType: products.productType, lowStockThreshold: products.lowStockThreshold }).from(products).where(eq(products.organizationId, organizationId)),
        queryDashboardCountsSqlTx(tx, organizationId),
        tx.select({ id: warehouses.id, warehouseType: warehouses.warehouseType }).from(warehouses).where(eq(warehouses.organizationId, organizationId)),
        tx.select({ id: salesReceipts.id, status: salesReceipts.status, whtAmountMinor: salesReceipts.whtAmountMinor }).from(salesReceipts).where(and(eq(salesReceipts.organizationId, organizationId), ne(salesReceipts.status, 'voided'))),
        tx.select({ id: receiptUnitAllocations.id, settlementId: receiptUnitAllocations.settlementId, businessUnitId: receiptUnitAllocations.businessUnitId, allocatedAmountMinor: receiptUnitAllocations.allocatedAmountMinor, cashAmountMinor: receiptUnitAllocations.cashAmountMinor, createdAt: receiptUnitAllocations.createdAt }).from(receiptUnitAllocations).where(and(eq(receiptUnitAllocations.organizationId, organizationId), eq(receiptUnitAllocations.settlementType, 'SR'))),
      ]);

      const { tb, periodPnl, cashFlowSeries } = ledger;
      const cashByUnit = computeDivisionCashCollectedMap(rcpRows, allocRows);
      const arBuckets = computeAgingBuckets(openSales.map((i) => ({ dueDate: i.dueDate, balanceMinor: i.balanceDueMinor })), today);
      const apBuckets = computeAgingBuckets(openBills.map((b) => ({ dueDate: b.dueDate, balanceMinor: b.balanceDueMinor })), today);

      const tbByCode = new Map(tb.rows.map((r) => [r.accountCode, r.netDebitMinor - r.netCreditMinor]));
      const activeBanks = acctRows.filter((a) => a.isBankOrCash && a.status === 'active');
      const bankBalances = activeBanks.map((a) => ({ code: a.code, name: a.name, balance: minorToNumber(tbByCode.get(a.code) ?? 0n) }));
      const totalCashAndBankMinor = activeBanks.reduce((acc, a) => acc + (tbByCode.get(a.code) ?? 0n), 0n);

      const quarantineWhIds = new Set(whRows.filter((w) => w.warehouseType === 'quarantine_claim').map((w) => w.id));
      const sellableLayers = activeLayers.filter((l) => !quarantineWhIds.has(l.warehouseId));
      const stockValuationMinor = sellableLayers.reduce((acc, l) => {
        if (l.remainingCostMinor !== null && l.remainingCostMinor !== undefined) {
          return acc + l.remainingCostMinor;
        }

        return acc + (BigInt(Math.round(Number(l.qtyRemainingBase) * 10_000)) * (l.unitCostMinor + l.landedCostPerUnitMinor) + 5000n) / 10_000n;
      }, 0n);

      const whTypeById = new Map(whRows.map((w) => [w.id, w.warehouseType]));
      let atRiskLots = 0;

      for (const lot of activeLots) {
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
      const pdcrMinor = pendingPdcs.filter((p) => p.direction === 'PDCR').reduce((acc, p) => acc + p.amountMinor, 0n);
      const pdcpMinor = pendingPdcs.filter((p) => p.direction === 'PDCP').reduce((acc, p) => acc + p.amountMinor, 0n);
      const custById = new Map(custRows.map((c) => [c.id, c.businessName]));
      const suppById = new Map(suppRows.map((s) => [s.id, s.businessName]));
      const cmpDesc = (a: bigint, b: bigint): number => (b > a ? 1 : Number(b < a) * -1);

      return {
        today, roleView, period, periodRange,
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
          openOrdersCount: counts.openOrdersCount,
          openClaimsCount: counts.openClaimsCount,
        },
        stockHealth,
        cashFlowSeries,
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
        unitSummary: unitRows.map((u) => ({
          id: u.id, code: u.code, name: u.name,
          collected: minorToNumber(cashByUnit.get(u.id) ?? 0n),
          receivable: minorToNumber(unitReceivables.get(u.id) ?? 0n),
        })),
        topCustomers: aggregateTopParties(openSales.map((i) => ({ partyId: i.customerId, balanceMinor: i.balanceDueMinor })), custById, 20),
        topSuppliers: hideCost ? [] : aggregateTopParties(openBills.map((b) => ({ partyId: b.supplierId, balanceMinor: b.balanceDueMinor })), suppById, 10),
        topOverdueDebtors: openSales.sort((a, b) => cmpDesc(a.balanceDueMinor, b.balanceDueMinor)).slice(0, 5)
          .map((i) => ({ invoiceNumber: i.invoiceNumber, customerName: custById.get(i.customerId) ?? 'Customer', dueDate: i.dueDate, balanceDue: minorToNumber(i.balanceDueMinor) })),
        topOpenBills: hideCost ? [] : openBills.sort((a, b) => cmpDesc(a.balanceDueMinor, b.balanceDueMinor)).slice(0, 5)
          .map((b) => ({ billNumber: b.billNumber, supplierName: suppById.get(b.supplierId) ?? 'Supplier', dueDate: b.dueDate, balanceDue: minorToNumber(b.balanceDueMinor) })),
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}
