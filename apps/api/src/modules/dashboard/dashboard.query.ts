import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import {
  accounts, businessUnits, organizations, postDatedCheques,
  withTenantTx, type TezAccountDb,
} from '@tezaccount/db';
import { minorToNumber } from '@tezaccount/shared';
import { assertOrgBranchTx } from '../../infra/request-branch.js';
import { todayIsoDate } from '../../infra/tenant-context.js';
import { scheduleSnapshotRefresh } from '../ledger/ledger-month-snapshot-builder.helper.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';
import { canActorViewBankDetails, isCostHiddenForActorTx, type CostActorContext } from '../pdf/pdf-access.helper.js';
import {
  queryDashboardAgingAndTopSqlTx,
  queryDashboardDivisionCashSqlTx,
  queryDashboardStockSqlTx,
} from './dashboard-metrics-sql.helper.js';
import { computeDashboardPeriodRange, type DashboardPeriod } from './dashboard-series.helper.js';
import {
  loadDashboardLedgerTx,
  queryDashboardCountsSqlTx,
  queryDashboardUnitReceivablesSqlTx,
} from './dashboard-sql.helper.js';
import { queryDashboardTodaySqlTx } from './dashboard-today-sql.helper.js';
import { queryMonthlySalesReturnsSqlTx } from './dashboard-trend-sql.helper.js';

const EMPTY_AGING_BUCKETS = { current: 0, d1To30: 0, d31To60: 0, d61To90: 0, d90Plus: 0, total: 0 };

export async function getExecutiveDashboard(
  db: TezAccountDb,
  organizationId: string,
  roleView = 'executive',
  period: DashboardPeriod = 'fy',
  monthsCount = 12,
  actor?: CostActorContext,
  branchId?: string
) {
  const staleMonthsOut = new Set<string>();
  const result = await withTenantTx(
    db,
    organizationId,
    async (tx) => {
      if (branchId) {
        await assertOrgBranchTx(tx, organizationId, branchId, { activeOnly: false });
      }

      const today = todayIsoDate();
      const scoped = Boolean(branchId);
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
        [org], ledger, arData, apData, pdcAgg, stockData,
        unitRows, unitReceivables, cashByUnit, counts, salesReturnsSeries, todayData,
      ] = await Promise.all([
        tx.select({ name: organizations.name, baseCurrency: organizations.baseCurrency, fiscalMode: organizations.fiscalMode }).from(organizations).where(eq(organizations.id, organizationId)).limit(1),
        loadDashboardLedgerTx(tx, { organizationId, acctRows, today, period, periodRange, monthsCount, hideCost, canViewBanks, branchId, staleMonthsOut }),
        scoped ? Promise.resolve(null) : queryDashboardAgingAndTopSqlTx(tx, { organizationId, today, kind: 'ar' }),
        hideCost || scoped ? Promise.resolve(null) : queryDashboardAgingAndTopSqlTx(tx, { organizationId, today, kind: 'ap' }),
        canViewBanks && !scoped
          ? tx
              .select({ direction: postDatedCheques.direction, total: sql<string>`COALESCE(SUM(${postDatedCheques.amountMinor}), 0)::text` })
              .from(postDatedCheques)
              .where(and(eq(postDatedCheques.organizationId, organizationId), inArray(postDatedCheques.status, ['received', 'presented'])))
              .groupBy(postDatedCheques.direction)
          : Promise.resolve([]),
        queryDashboardStockSqlTx(tx, organizationId, today, branchId),
        tx.select({ id: businessUnits.id, code: businessUnits.code, name: businessUnits.name }).from(businessUnits).where(eq(businessUnits.organizationId, organizationId)).orderBy(asc(businessUnits.priorityRank)),
        scoped ? Promise.resolve(new Map<string, bigint>()) : queryDashboardUnitReceivablesSqlTx(tx, organizationId),
        scoped ? Promise.resolve(new Map<string, bigint>()) : queryDashboardDivisionCashSqlTx(tx, organizationId),
        queryDashboardCountsSqlTx(tx, organizationId, branchId),
        queryMonthlySalesReturnsSqlTx(tx, { organizationId, todayIso: today, monthsCount, branchId }),
        queryDashboardTodaySqlTx(tx, organizationId, today, branchId),
      ]);

      const { periodPnl, cashFlowSeries, pnlSeries } = ledger;
      const tb = ledger.tb;
      const tbByCode = new Map(tb.rows.map((r) => [r.accountCode, r.netDebitMinor - r.netCreditMinor]));
      const activeBanks = acctRows.filter((a) => a.isBankOrCash && a.status === 'active');
      const bankBalances = activeBanks.map((a) => ({ code: a.code, name: a.name, balance: minorToNumber(tbByCode.get(a.code) ?? 0n) }));
      const totalCashAndBankMinor = activeBanks.reduce((acc, a) => acc + (tbByCode.get(a.code) ?? 0n), 0n);
      const pdcrMinor = BigInt(pdcAgg.find((p) => p.direction === 'PDCR')?.total ?? '0');
      const pdcpMinor = BigInt(pdcAgg.find((p) => p.direction === 'PDCP')?.total ?? '0');
      const expenseBreakdown = hideCost
        ? []
        : periodPnl.lines
            .filter((l) => l.category === 'expense' && l.amountMinor > 0n)
            .sort((a, b) => (b.amountMinor > a.amountMinor ? 1 : Number(b.amountMinor < a.amountMinor) * -1))
            .slice(0, 6)
            .map((l) => ({
              accountCode: l.accountCode,
              accountName: l.accountName,
              isCogs: l.accountCode.startsWith('51'),
              amount: minorToNumber(l.amountMinor),
            }));

      return {
        today, roleView, period, periodRange, branchScoped: scoped,
        orgName: org?.name ?? 'TezAccount',
        baseCurrency: org?.baseCurrency ?? 'PKR',
        fiscalMode: org?.fiscalMode ?? 'off',
        kpis: {
          cashAndBank: canViewBanks ? minorToNumber(totalCashAndBankMinor) : null,
          cashInHand: canViewBanks ? minorToNumber(tbByCode.get(NOMINAL_CODES.CASH_ON_HAND) ?? 0n) : null,
          receivablesOpen: arData ? arData.buckets.total : null,
          netDebtorsGl: scoped ? null : minorToNumber(tbByCode.get(NOMINAL_CODES.DEBTORS) ?? 0n),
          payablesOpenBills: hideCost || !apData ? null : apData.buckets.total,
          netCreditorsGl: hideCost || scoped ? null : minorToNumber(-(tbByCode.get(NOMINAL_CODES.TRADE_CREDITORS) ?? 0n)),
          stockValuation: hideCost ? null : minorToNumber(stockData.stockValuationMinor),
          revenue: minorToNumber(periodPnl.revenueMinor),
          costOfSales: hideCost ? null : minorToNumber(periodPnl.costOfSalesMinor),
          operatingExpenses: hideCost ? null : minorToNumber(periodPnl.operatingExpensesMinor),
          grossProfit: hideCost ? null : minorToNumber(periodPnl.grossProfitMinor),
          expenses: hideCost ? null : minorToNumber(periodPnl.costOfSalesMinor + periodPnl.operatingExpensesMinor),
          netProfit: hideCost ? null : minorToNumber(periodPnl.netProfitMinor),
          trialBalanceBalanced: tb.isBalanced,
          trialBalanceTotal: minorToNumber(tb.totalClosingDebitMinor),
          atRiskLots: stockData.atRiskLots,
          lowStockCount: stockData.stockHealth.lowStock,
          pendingPdcr: canViewBanks && !scoped ? minorToNumber(pdcrMinor) : null,
          pendingPdcp: hideCost || scoped || !canViewBanks ? null : minorToNumber(pdcpMinor),
          openOrdersCount: counts.openOrdersCount,
          openClaimsCount: scoped ? null : counts.openClaimsCount,
          todaySalesCount: todayData.todaySalesCount,
          todaySalesAmount: minorToNumber(todayData.todaySalesMinor),
          overdueCustomersCount: todayData.overdueCustomersCount,
          pendingApprovalsCount: scoped ? null : todayData.pendingApprovalsCount,
        },
        stockHealth: stockData.stockHealth,
        cashFlowSeries,
        pnlSeries,
        salesReturnsSeries,
        expenseBreakdown,
        agingChart: {
          receivables: arData?.chart ?? [],
          payables: hideCost || !apData ? [] : apData.chart,
        },
        aging: {
          receivables: arData?.buckets ?? EMPTY_AGING_BUCKETS,
          payables: hideCost || !apData ? EMPTY_AGING_BUCKETS : apData.buckets,
        },
        bankBalances: canViewBanks ? bankBalances : [],
        unitSummary: scoped ? [] : unitRows.map((u) => ({
          id: u.id, code: u.code, name: u.name,
          collected: minorToNumber(cashByUnit.get(u.id) ?? 0n),
          receivable: minorToNumber(unitReceivables.get(u.id) ?? 0n),
        })),
        topCustomers: arData?.topParties ?? [],
        topSuppliers: hideCost || !apData ? [] : apData.topParties,
        topOverdueDebtors: (arData?.topDocs ?? []).map((d) => ({
          invoiceNumber: d.docNumber, customerName: d.partyName, dueDate: d.dueDate, balanceDue: d.balanceDue,
        })),
        topOpenBills: hideCost || !apData
          ? []
          : apData.topDocs.map((d) => ({
              billNumber: d.docNumber, supplierName: d.partyName, dueDate: d.dueDate, balanceDue: d.balanceDue,
            })),
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );

  scheduleSnapshotRefresh(db, organizationId, [...staleMonthsOut]);

  return result;
}
