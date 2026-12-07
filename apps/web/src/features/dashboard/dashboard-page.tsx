import { useState } from 'react';
import { ArrowRight, CheckCircle2, ShieldAlert } from 'lucide-react';
import { formatCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import type { NavigateFn } from '../../app/nav-items';
import { useUrlParam } from '../../app/url-state';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { DateText } from '../../components/ui/date-text';
import { QueryErrorState } from '../../components/ui/query-error-state';
import { useSmartSettings } from '../settings/smart-settings.queries';
import { DashboardAgingRing } from './dashboard-aging-ring';
import { DashboardBankStockCol } from './dashboard-bank-stock-col';
import { DashboardCashflowChart } from './dashboard-cashflow-chart';
import { DashboardPartyCard } from './dashboard-party-card';
import type { DashboardPeriod } from './dashboard.api';
import { useDashboardOverview } from './dashboard.queries';

export interface DashboardPageProps {
  onNavigate: NavigateFn;
}

const PERIOD_OPTIONS: Array<{ id: DashboardPeriod; label: string }> = [
  { id: 'fy', label: 'This Financial Year' }, { id: 'month', label: 'This Month' }, { id: 'last_month', label: 'Last Month' },
  { id: 'week', label: 'This Week' }, { id: 'last_week', label: 'Last Week' },
  { id: 'q1', label: 'Quarter 1' }, { id: 'q2', label: 'Quarter 2' }, { id: 'q3', label: 'Quarter 3' }, { id: 'q4', label: 'Quarter 4' },
  { id: 'all', label: 'All Time' },
];

export function DashboardPage({ onNavigate }: DashboardPageProps) {
  const { t } = useLocale();
  const [periodParam, setPeriodParam] = useUrlParam('period', 'fy');
  const period = (PERIOD_OPTIONS.some((p) => p.id === periodParam) ? periodParam : 'fy') as DashboardPeriod;
  const [months, setMonths] = useState(6);
  const dashQuery = useDashboardOverview('executive', period, months);
  const smartQuery = useSmartSettings();
  const showDivisions = smartQuery.data?.modules.divisions ?? true;

  if (dashQuery.isPending && !dashQuery.data) {
    return <div className="py-12 text-center text-sm text-zinc-500">Loading business overview...</div>;
  }

  if (dashQuery.isError || !dashQuery.data) {
    return (
      <QueryErrorState
        title="Failed to load dashboard"
        error={dashQuery.error}
        onRetry={() => void dashQuery.refetch()}
      />
    );
  }

  const d = dashQuery.data;
  const netDebtors = d.kpis.netDebtorsGl ?? d.kpis.receivablesOpen;
  const arSubtitle =
    netDebtors < 0
      ? `Customer Advances Held: ${formatCurrency(Math.abs(netDebtors), t.currencyPrefix)}`
      : `Net Customer Balance: ${formatCurrency(netDebtors, t.currencyPrefix)}`;
  const pendingCheques = (d.kpis.pendingPdcr ?? 0) + (d.kpis.pendingPdcp ?? 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-zinc-950 dark:text-white">{d.orgName}</h1>
          <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
            Business Overview · As of <DateText value={d.today} /> ({d.baseCurrency})
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {d.kpis.atRiskLots > 0 && (
            <button
              type="button"
              onClick={() => onNavigate('warranty')}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-rose-500/20 bg-rose-500/10 px-2.5 text-xs font-medium text-rose-700 dark:text-rose-300"
            >
              <ShieldAlert className="size-3.5" /> {d.kpis.atRiskLots} warranty expiring
            </button>
          )}
          {pendingCheques > 0 && (
            <button
              type="button"
              onClick={() => onNavigate('banking')}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-amber-500/20 bg-amber-500/10 px-2.5 text-xs font-medium text-amber-800 dark:text-amber-300"
            >
              {pendingCheques} pending cheque(s)
            </button>
          )}
          <Badge color={d.kpis.trialBalanceBalanced ? 'emerald' : 'rose'}>
            <CheckCircle2 className="size-3.5" /> {d.kpis.trialBalanceBalanced ? 'Books Balanced' : 'Check Trial Balance'}
          </Badge>
          <select
            aria-label="Dashboard reporting period"
            value={period}
            onChange={(e) => setPeriodParam(e.target.value)}
            className="h-8 cursor-pointer rounded-lg border border-zinc-950/10 bg-white px-2.5 text-xs font-medium text-zinc-800 outline-none hover:border-zinc-950/20 dark:border-white/10 dark:bg-zinc-900 dark:text-zinc-200"
          >
            {PERIOD_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
        <DashboardAgingRing
          title="Money to Receive (Customers)"
          subtitle={arSubtitle}
          currencyPrefix={t.currencyPrefix}
          buckets={d.agingChart.receivables}
          total={d.aging.receivables.total}
          onViewReport={() => onNavigate('reports', { reportId: 'ar_aging' })}
        />
        <DashboardAgingRing
          title="Money to Pay (Suppliers)"
          subtitle={`Net Supplier Balance: ${formatCurrency(d.kpis.netCreditorsGl, t.currencyPrefix)}`}
          currencyPrefix={t.currencyPrefix}
          buckets={d.agingChart.payables}
          total={d.aging.payables.total}
          onViewReport={() => onNavigate('reports', { reportId: 'ap_aging' })}
        />

        <DashboardBankStockCol
          bankBalances={d.bankBalances}
          stockHealth={d.stockHealth}
          stockValuation={d.kpis.stockValuation}
          currencyPrefix={t.currencyPrefix}
          onNavigate={onNavigate}
        />
      </div>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
        <div className="xl:col-span-2">
          <DashboardCashflowChart
            series={d.cashFlowSeries}
            months={months}
            currencyPrefix={t.currencyPrefix}
            onChangeMonths={setMonths}
          />
        </div>
        <div className="flex flex-col justify-between rounded-xl border border-zinc-950/10 bg-white p-5 dark:border-white/10 dark:bg-zinc-900/60">
          <div>
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-zinc-950 dark:text-white">Profit &amp; Loss</h3>
              <Button size="xs" variant="outline" onClick={() => onNavigate('reports', { reportId: 'profit_and_loss' })}>
                Reports <ArrowRight className="size-3 rtl:rotate-180" />
              </Button>
            </div>
            <div className="mt-4 space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="text-zinc-500">Sales Revenue</span>
                <span className="font-mono-num font-semibold text-emerald-600 dark:text-emerald-400">
                  {formatCurrency(d.kpis.revenue, t.currencyPrefix)}
                </span>
              </div>
              <div className="flex items-center justify-between text-xs">
                <span className="text-zinc-500">Cost of Goods &amp; Expenses</span>
                <span className="font-mono-num font-semibold text-rose-600 dark:text-rose-400">
                  {formatCurrency(d.kpis.expenses, t.currencyPrefix)}
                </span>
              </div>
              <div className="flex items-center justify-between border-t border-zinc-950/10 pt-3 text-sm dark:border-white/10">
                <span className="font-semibold text-zinc-900 dark:text-white">Net Profit</span>
                <span className="font-mono-num font-bold text-zinc-950 dark:text-white">
                  {formatCurrency(d.kpis.netProfit, t.currencyPrefix)}
                </span>
              </div>
            </div>
          </div>

          {showDivisions && d.unitSummary.length > 0 && (
            <div className="mt-5 border-t border-zinc-950/10 pt-4 dark:border-white/10">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">Division Cashbox</p>
              <div className="mt-2 space-y-1.5 text-xs">
                {d.unitSummary.map((u) => (
                  <div key={u.id} className="flex items-center justify-between">
                    <span className="text-zinc-600 dark:text-zinc-300">{u.name}</span>
                    <span className="font-mono-num text-emerald-600 dark:text-emerald-400">
                      +{formatCurrency(u.collected, '')} <span className="text-zinc-400">/ {formatCurrency(u.receivable, '')}</span>
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        <DashboardPartyCard
          title="Top Open Customers"
          actionLabel="All Customers"
          emptyText="No open customer balances."
          docNoun="invoice"
          currencyPrefix={t.currencyPrefix}
          rows={d.topCustomers}
          onAction={() => onNavigate('sales-customers')}
          onSelectParty={(customerId) => onNavigate('sales-customers', { customerId })}
        />
        <DashboardPartyCard
          title="Top Open Suppliers"
          actionLabel="All Suppliers"
          emptyText="No open supplier bills."
          docNoun="bill"
          currencyPrefix={t.currencyPrefix}
          rows={d.topSuppliers}
          onAction={() => onNavigate('purchase-suppliers')}
          onSelectParty={(supplierId) => onNavigate('purchases', { supplierId, action: 'pay' })}
        />
      </div>
    </div>
  );
}
