import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ParseKeys } from 'i18next';
import { CheckCircle2, ShieldAlert } from 'lucide-react';
import { formatDisplayCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import type { NavigateFn } from '../../app/nav-items';
import { BranchFilterSelect } from '../../app/branch-filter-select';
import { useUrlParam } from '../../app/url-state';
import { Badge } from '../../components/ui/badge';
import { DateText } from '../../components/ui/date-text';
import { PageSkeleton } from '../../components/ui/page-skeleton';
import { QueryErrorState } from '../../components/ui/query-error-state';
import { Select } from '../../components/ui/select';
import { useSmartSettings } from '../settings/smart-settings.queries';
import { DashboardAgingRing } from './dashboard-aging-ring';
import { DashboardBankStockCol } from './dashboard-bank-stock-col';
import { DashboardCashflowChart } from './dashboard-cashflow-chart';
import { DashboardPartyCard } from './dashboard-party-card';
import { DashboardPnlTrendChart } from './dashboard-pnl-trend-chart';
import { DashboardProfitLossCard } from './dashboard-profit-loss-card';
import { DashboardSalesReturnsChart } from './dashboard-sales-returns-chart';
import { DashboardTopSection } from './dashboard-top-section';
import type { DashboardPeriod } from './dashboard.api';
import { useDashboardOverview } from './dashboard.queries';

export interface DashboardPageProps {
  onNavigate: NavigateFn;
}

type DashboardKey = ParseKeys<'dashboard'>;

const PERIOD_OPTIONS: Array<{ id: DashboardPeriod; labelKey: DashboardKey }> = [
  { id: 'fy', labelKey: 'periods.fy' },
  { id: 'month', labelKey: 'periods.month' },
  { id: 'last_month', labelKey: 'periods.lastMonth' },
  { id: 'week', labelKey: 'periods.week' },
  { id: 'last_week', labelKey: 'periods.lastWeek' },
  { id: 'q1', labelKey: 'periods.q1' },
  { id: 'q2', labelKey: 'periods.q2' },
  { id: 'q3', labelKey: 'periods.q3' },
  { id: 'q4', labelKey: 'periods.q4' },
  { id: 'all', labelKey: 'periods.all' },
];

export function DashboardPage({ onNavigate }: DashboardPageProps) {
  const { currencyPrefix } = useLocale();
  const { t } = useTranslation(['dashboard', 'common']);
  const [periodParam, setPeriodParam] = useUrlParam('period', 'fy');
  const period = (PERIOD_OPTIONS.some((p) => p.id === periodParam) ? periodParam : 'fy') as DashboardPeriod;
  const [months, setMonths] = useState(6);
  const [branchId, setBranchId] = useUrlParam('branch', '');
  const dashQuery = useDashboardOverview('executive', period, months, branchId);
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
  const pendingCheques = (d.kpis.pendingPdcr ?? 0) + (d.kpis.pendingPdcp ?? 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-zinc-950 dark:text-white">{d.orgName}</h1>
          <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
            {t('overview')} · {t('asOf')} <DateText value={d.today} /> ({d.baseCurrency})
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {d.kpis.atRiskLots > 0 && (
            <button
              type="button"
              onClick={() => onNavigate('warranty')}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-rose-500/20 bg-rose-500/10 px-2.5 text-xs font-medium text-rose-700 dark:text-rose-300"
            >
              <ShieldAlert className="size-3.5" /> {t('warrantyExpiring', { count: d.kpis.atRiskLots })}
            </button>
          )}
          {pendingCheques > 0 && (
            <button
              type="button"
              onClick={() => onNavigate('banking')}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-amber-500/20 bg-amber-500/10 px-2.5 text-xs font-medium text-amber-800 dark:text-amber-300"
            >
              {t('pendingCheques', { count: pendingCheques })}
            </button>
          )}
          <Badge color={d.kpis.trialBalanceBalanced ? 'emerald' : 'rose'} className="h-8 rounded-lg px-2.5">
            <CheckCircle2 className="size-3.5" /> {d.kpis.trialBalanceBalanced ? t('booksBalanced') : t('checkTrialBalance')}
          </Badge>
          <BranchFilterSelect value={branchId} onChange={setBranchId} className="w-[160px]" />
          <Select
            compact
            ariaLabel={t('periodAria')}
            value={period}
            options={PERIOD_OPTIONS.map((opt) => ({ value: opt.id, label: t(opt.labelKey) }))}
            className="w-[176px]"
            onChange={(next) => setPeriodParam(next)}
          />
        </div>
      </div>

      <DashboardTopSection kpis={d.kpis} currencyPrefix={currencyPrefix} branchScoped={d.branchScoped} onNavigate={onNavigate} />

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
        {!d.branchScoped && (
          <>
          <DashboardAgingRing
            title={t('receivable.title')}
            subtitle={arSubtitle}
            currencyPrefix={currencyPrefix}
            buckets={d.agingChart.receivables}
            total={d.aging.receivables.total}
            onViewReport={() => onNavigate('reports', { reportId: 'ar_aging' })}
          />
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
          </>
        )}

        <DashboardBankStockCol
          bankBalances={d.bankBalances}
          stockHealth={d.stockHealth}
          stockValuation={d.kpis.stockValuation}
          currencyPrefix={currencyPrefix}
          onNavigate={onNavigate}
        />
      </div>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
        <div className="xl:col-span-2">
          <DashboardCashflowChart
            series={d.cashFlowSeries}
            months={months}
            currencyPrefix={currencyPrefix}
            onChangeMonths={setMonths}
          />
        </div>
        <DashboardProfitLossCard
          kpis={d.kpis}
          expenseBreakdown={d.expenseBreakdown ?? []}
          unitSummary={d.unitSummary}
          showDivisions={showDivisions}
          currencyPrefix={currencyPrefix}
          onOpenReport={() => onNavigate('reports', { reportId: 'profit_and_loss' })}
        />
      </div>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        <DashboardPnlTrendChart
          series={d.pnlSeries ?? []}
          months={months}
          currencyPrefix={currencyPrefix}
        />
        <DashboardSalesReturnsChart
          series={d.salesReturnsSeries ?? []}
          months={months}
          currencyPrefix={currencyPrefix}
          onViewInvoices={() => onNavigate('sales-invoices')}
        />
      </div>

      {!d.branchScoped && (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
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
        </div>
      )}
    </div>
  );
}
