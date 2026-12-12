import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import type { NavigateFn } from '../../app/nav-items';
import { useUrlParam } from '../../app/url-state';
import { PageSkeleton } from '../../components/ui/page-skeleton';
import { QueryErrorState } from '../../components/ui/query-error-state';
import { useSmartSettings } from '../settings/smart-settings.queries';
import { DashboardAgingRing } from './dashboard-aging-ring';
import { DashboardBankStockCol } from './dashboard-bank-stock-col';
import { DashboardCashflowChart } from './dashboard-cashflow-chart';
import { DashboardPartyCard } from './dashboard-party-card';
import { DashboardPnlTrendChart } from './dashboard-pnl-trend-chart';
import { DashboardProfitLossCard } from './dashboard-profit-loss-card';
import { DashboardSalesReturnsChart } from './dashboard-sales-returns-chart';
import { DashboardTopSection } from './dashboard-top-section';
import { DashboardHeader, dashboardPeriod } from './dashboard-header';
import { DashboardViews, useDashboardViews } from './dashboard-views';
import { useDashboardOverview } from './dashboard.queries';

export interface DashboardPageProps {
  onNavigate: NavigateFn;
}

export function DashboardPage({ onNavigate }: DashboardPageProps) {
  const { currencyPrefix } = useLocale();
  const { t } = useTranslation(['dashboard', 'common']);
  const [periodParam, setPeriodParam] = useUrlParam('period', 'fy');
  const period = dashboardPeriod(periodParam);
  const [months, setMonths] = useState(6);
  const [branchId, setBranchId] = useUrlParam('branch', '');
  const dashQuery = useDashboardOverview('executive', period, months, branchId);
  const views = useDashboardViews(dashQuery.data?.branchScoped ?? false);
  const smartQuery = useSmartSettings();
  const showDivisions = smartQuery.data?.modules.divisions ?? true;

  if (dashQuery.isPending && !dashQuery.data) {
    return <PageSkeleton variant="dashboard" label={t('loading')} />;
  }

  if (dashQuery.isError || !dashQuery.data) {
    return (
      <QueryErrorState
        title={t('loadFailed')}
        error={dashQuery.error}
        onRetry={() => void dashQuery.refetch()}
      />
    );
  }

  const d = dashQuery.data;
  const netDebtors = d.kpis.netDebtorsGl ?? d.kpis.receivablesOpen ?? 0;
  const arSubtitle =
    netDebtors < 0
      ? t('receivable.advancesHeld', { amount: formatDisplayCurrency(Math.abs(netDebtors), currencyPrefix) })
      : t('receivable.netBalance', { amount: formatDisplayCurrency(netDebtors, currencyPrefix) });
  const bank = views.shows('bank');
  const stock = views.shows('stock');

  return (
    <div className="space-y-6">
      <DashboardHeader d={d} onNavigate={onNavigate} branchId={branchId} setBranchId={setBranchId} period={period} onPeriod={setPeriodParam} />
      <DashboardViews {...views} />

      <DashboardTopSection showSummary={views.shows('summary')} kpis={d.kpis} currencyPrefix={currencyPrefix} branchScoped={d.branchScoped} onNavigate={onNavigate} />

      <div className="grid grid-cols-1 gap-5 empty:hidden xl:grid-cols-[repeat(auto-fit,minmax(min(100%,320px),1fr))]">
        {views.shows('receivable') && (
          <DashboardAgingRing
            title={t('receivable.title')}
            subtitle={arSubtitle}
            currencyPrefix={currencyPrefix}
            buckets={d.agingChart.receivables}
            total={d.aging.receivables.total}
            onViewReport={() => onNavigate('reports', { reportId: 'ar_aging' })}
          />
        )}
        {views.shows('payable') && (
          <DashboardAgingRing
            title={t('payable.title')}
            subtitle={d.kpis.netCreditorsGl === null
              ? t('hiddenForRole')
              : t('payable.netBalance', { amount: formatDisplayCurrency(d.kpis.netCreditorsGl, currencyPrefix) })}
            currencyPrefix={currencyPrefix}
            buckets={d.agingChart.payables}
            total={d.aging.payables.total}
            onViewReport={() => onNavigate('reports', { reportId: 'ap_aging' })}
          />
        )}

        {(bank || stock) && (
          <DashboardBankStockCol showBank={bank} showStock={stock}
            bankBalances={d.bankBalances}
            stockHealth={d.stockHealth}
            stockValuation={d.kpis.stockValuation}
            currencyPrefix={currencyPrefix}
            onNavigate={onNavigate}
          />
        )}
      </div>

      <div className="grid gap-5 empty:hidden xl:grid-cols-[2fr_1fr] xl:[&>*:only-child]:col-span-full">
        {views.shows('cashflow') && (
          <DashboardCashflowChart
            series={d.cashFlowSeries}
            months={months}
            currencyPrefix={currencyPrefix}
            onChangeMonths={setMonths}
          />
        )}
        {views.shows('profitLoss') && (
          <DashboardProfitLossCard
            kpis={d.kpis}
            expenseBreakdown={d.expenseBreakdown ?? []}
            unitSummary={d.unitSummary}
            showDivisions={showDivisions}
            currencyPrefix={currencyPrefix}
            onOpenReport={() => onNavigate('reports', { reportId: 'profit_and_loss' })}
          />
        )}
      </div>

      <div className="grid grid-cols-1 gap-5 empty:hidden xl:grid-cols-2 xl:[&>*:only-child]:col-span-full">
        {views.shows('pnlTrend') && (
          <DashboardPnlTrendChart
            series={d.pnlSeries ?? []}
            months={months}
            currencyPrefix={currencyPrefix}
          />
        )}
        {views.shows('salesReturns') && (
          <DashboardSalesReturnsChart
            series={d.salesReturnsSeries ?? []}
            months={months}
            currencyPrefix={currencyPrefix}
            onViewInvoices={() => onNavigate('sales-invoices')}
          />
        )}
      </div>

      <div className="grid grid-cols-1 gap-5 empty:hidden xl:grid-cols-2 xl:[&>*:only-child]:col-span-full">
        {views.shows('topCustomers') && (
          <DashboardPartyCard
            title={t('topCustomers.title')}
            actionLabel={t('topCustomers.action')}
            emptyText={t('topCustomers.empty')}
            docKind="invoice"
            totalOpenBalance={d.aging.receivables.total}
            currencyPrefix={currencyPrefix}
            rows={d.topCustomers}
            onAction={() => onNavigate('sales-customers')}
            onSelectParty={(customerId) => onNavigate('sales-customers', { customerId })}
          />
        )}
        {views.shows('topSuppliers') && (
          <DashboardPartyCard
            title={t('topSuppliers.title')}
            actionLabel={t('topSuppliers.action')}
            emptyText={t('topSuppliers.empty')}
            docKind="bill"
            totalOpenBalance={d.aging.payables.total}
            currencyPrefix={currencyPrefix}
            rows={d.topSuppliers}
            onAction={() => onNavigate('purchase-suppliers')}
            onSelectParty={(supplierId) => onNavigate('purchase-suppliers', { supplierId })}
          />
        )}
      </div>
    </div>
  );
}
