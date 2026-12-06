import { useState } from 'react';
import { ArrowRight, CheckCircle2, FilePlus2, ShieldAlert, Zap } from 'lucide-react';
import { formatCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import type { AppSection } from '../../app/nav-items';
import { useUrlParam } from '../../app/url-state';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { SectionHeader } from '../../components/ui/section-header';
import { useSmartSettings } from '../settings/smart-settings.queries';
import { DashboardAgingRing } from './dashboard-aging-ring';
import { DashboardCashflowChart } from './dashboard-cashflow-chart';
import { DashboardPartyCard } from './dashboard-party-card';
import { DashboardStockHealth } from './dashboard-stock-health';
import type { DashboardPeriod } from './dashboard.api';
import { useDashboardOverview } from './dashboard.queries';

export interface DashboardPageProps {
  onNavigate: (section: AppSection) => void;
}

const PERIOD_OPTIONS: Array<{ id: DashboardPeriod; label: string }> = [
  { id: 'week', label: 'This Week' }, { id: 'month', label: 'This Month' },
  { id: 'q1', label: 'Q1' }, { id: 'q2', label: 'Q2' }, { id: 'q3', label: 'Q3' }, { id: 'q4', label: 'Q4' },
  { id: 'fy', label: 'This FY' }, { id: 'all', label: 'All Time' },
];

export function DashboardPage({ onNavigate }: DashboardPageProps) {
  const { t } = useLocale();
  const [periodParam, setPeriodParam] = useUrlParam('period', 'month');
  const period = (PERIOD_OPTIONS.some((p) => p.id === periodParam) ? periodParam : 'month') as DashboardPeriod;
  const [months, setMonths] = useState(6);
  const dashQuery = useDashboardOverview('executive', period, months);
  const smartQuery = useSmartSettings();
  const showDivisions = smartQuery.data?.modules.divisions ?? true;

  if (dashQuery.isPending && !dashQuery.data) {
    return <div className="py-10 text-center text-sm text-zinc-500">Loading live business overview...</div>;
  }

  if (dashQuery.isError || !dashQuery.data) {
    return (
      <div className="rounded-xl border border-rose-500/20 bg-rose-500/10 p-4 text-sm text-rose-700 dark:text-rose-300">
        Failed to load dashboard: {(dashQuery.error as Error | null)?.message ?? 'Unknown error'}
      </div>
    );
  }

  const d = dashQuery.data;
  const kpiCards = [
    { label: 'Cash & Bank Balances', value: formatCurrency(d.kpis.cashAndBank, t.currencyPrefix), meta: `${d.bankBalances.length} active cash/bank accounts` },
    { label: 'Receivables (Customers)', value: formatCurrency(d.kpis.receivablesOpen, t.currencyPrefix), meta: `Pending Cheques: ${formatCurrency(d.kpis.pendingPdcr, t.currencyPrefix)}` },
    { label: 'Payables (Suppliers)', value: formatCurrency(d.kpis.payablesOpenBills, t.currencyPrefix), meta: `Net GL Creditors: ${formatCurrency(d.kpis.netCreditorsGl, t.currencyPrefix)}` },
    { label: 'Net Profit', value: formatCurrency(d.kpis.netProfit, t.currencyPrefix), meta: `Sales ${formatCurrency(d.kpis.revenue, '')} · Exp ${formatCurrency(d.kpis.expenses, '')}` },
  ];

  return (
    <div className="space-y-5">
      <SectionHeader
        title={d.orgName}
        subtitle={`Live double-entry business overview as of ${d.today} (${d.baseCurrency}).`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Badge color={d.kpis.trialBalanceBalanced ? 'emerald' : 'rose'}>
              <CheckCircle2 className="size-3.5" /> Ledger {d.kpis.trialBalanceBalanced ? 'Balanced' : 'Check'}
            </Badge>
            <Button size="xs" variant="outline" onClick={() => onNavigate('khata')}>
              <Zap className="size-3.5" /> Counter Mode
            </Button>
            <Button size="xs" variant="dark" onClick={() => onNavigate('new-invoice')}>
              <FilePlus2 className="size-3.5" /> New Invoice
            </Button>
          </div>
        }
      />

      <div className="flex flex-wrap items-center gap-1.5">
        {PERIOD_OPTIONS.map((opt) => (
          <Button
            key={opt.id}
            size="xs"
            variant={period === opt.id ? 'dark' : 'outline'}
            onClick={() => setPeriodParam(opt.id)}
          >
            {opt.label}
          </Button>
        ))}
        {d.kpis.atRiskLots > 0 && (
          <button
            type="button"
            onClick={() => onNavigate('warranty')}
            className="ms-auto inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-rose-500/20 bg-rose-500/10 px-2.5 py-1 text-xs font-semibold text-rose-700 dark:text-rose-300"
          >
            <ShieldAlert className="size-3.5" /> {d.kpis.atRiskLots} warranty lots expiring
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {kpiCards.map((card) => (
          <div key={card.label} className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900/60">
            <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">{card.label}</p>
            <p className="font-mono-num mt-1.5 text-lg font-semibold text-zinc-950 dark:text-white">{card.value}</p>
            <p className="mt-1 truncate text-xs text-zinc-500 dark:text-zinc-400">{card.meta}</p>
          </div>
        ))}
      </div>

      <DashboardStockHealth
        stockHealth={d.stockHealth}
        stockValuation={d.kpis.stockValuation}
        currencyPrefix={t.currencyPrefix}
        onOpenStock={() => onNavigate('price-lists')}
      />

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <DashboardAgingRing
          title="Receivables Aging"
          subtitle="Open customer invoices by days past due"
          currencyPrefix={t.currencyPrefix}
          buckets={d.agingChart.receivables}
          total={d.aging.receivables.total}
          onViewReport={() => onNavigate('reports')}
        />
        <DashboardAgingRing
          title="Payables Aging"
          subtitle="Open supplier bills by days past due"
          currencyPrefix={t.currencyPrefix}
          buckets={d.agingChart.payables}
          total={d.aging.payables.total}
          onViewReport={() => onNavigate('reports')}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <div className="xl:col-span-2">
          <DashboardCashflowChart
            series={d.cashFlowSeries}
            months={months}
            currencyPrefix={t.currencyPrefix}
            onChangeMonths={setMonths}
          />
        </div>
        <div className="rounded-xl border border-zinc-950/10 bg-white p-5 dark:border-white/10 dark:bg-zinc-900/60">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-zinc-950 dark:text-white">Bank & Cash Balances</h3>
            <Button size="xs" variant="outline" onClick={() => onNavigate('banking')}>
              Banking <ArrowRight className="size-3" />
            </Button>
          </div>
          <div className="mt-3 divide-y divide-zinc-950/5 dark:divide-white/5">
            {d.bankBalances.map((b) => (
              <div key={b.code} className="flex items-center justify-between py-2.5 text-xs">
                <span className="truncate font-medium text-zinc-700 dark:text-zinc-200">{b.name}</span>
                <span className="font-mono-num font-semibold text-zinc-950 dark:text-white">{formatCurrency(b.balance, t.currencyPrefix)}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <DashboardPartyCard
          title="Top Open Customers"
          actionLabel="Invoices"
          emptyText="No open customer balances."
          docNoun="invoice"
          currencyPrefix={t.currencyPrefix}
          rows={d.topCustomers}
          onAction={() => onNavigate('sales-invoices')}
        />
        <DashboardPartyCard
          title="Top Open Suppliers"
          actionLabel="Bills"
          emptyText="No open supplier bills."
          docNoun="bill"
          currencyPrefix={t.currencyPrefix}
          rows={d.topSuppliers}
          onAction={() => onNavigate('purchases')}
        />

        {showDivisions && (
          <div className="rounded-xl border border-zinc-950/10 bg-white p-5 dark:border-white/10 dark:bg-zinc-900/60">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-zinc-950 dark:text-white">Division Cashbox</h3>
              <Button size="xs" variant="outline" onClick={() => onNavigate('khata')}>
                Counter <ArrowRight className="size-3" />
              </Button>
            </div>
            <div className="mt-3 divide-y divide-zinc-950/5 dark:divide-white/5">
              {d.unitSummary.map((u) => (
                <div key={u.id} className="flex items-center justify-between py-2 text-xs">
                  <span className="font-medium text-zinc-700 dark:text-zinc-200">{u.name}</span>
                  <div className="font-mono-num text-end">
                    <p className="font-semibold text-emerald-600 dark:text-emerald-400">+{formatCurrency(u.collected, '')}</p>
                    <p className="text-[11px] text-zinc-500">Open {formatCurrency(u.receivable, '')}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
