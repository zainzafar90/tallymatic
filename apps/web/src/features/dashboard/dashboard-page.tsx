import { ArrowRight, CheckCircle2, FileBarChart2, ShieldAlert, Wallet } from 'lucide-react';
import { formatCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import type { AppSection } from '../../app/nav-items';
import { useUrlParam } from '../../app/url-state';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { SectionHeader } from '../../components/ui/section-header';
import { DashboardAgingCard } from './dashboard-aging-card';
import { useDashboardOverview } from './dashboard.queries';

export interface DashboardPageProps {
  onNavigate: (section: AppSection) => void;
}

const ROLE_VIEWS = [
  { id: 'executive', label: 'Executive' },
  { id: 'sales', label: 'Sales & AR' },
  { id: 'treasury', label: 'Treasury & Bank' },
  { id: 'inventory', label: 'Stock & Risk' },
] as const;

export function DashboardPage({ onNavigate }: DashboardPageProps) {
  const { t } = useLocale();
  const [roleView, setRoleView] = useUrlParam('view', 'executive');
  const dashQuery = useDashboardOverview(roleView);

  if (dashQuery.isPending && !dashQuery.data) {
    return <div className="py-10 text-center text-sm text-zinc-500">Loading live executive KPIs...</div>;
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
    { label: 'Cash & Bank Balances', value: formatCurrency(d.kpis.cashAndBank, t.currencyPrefix), meta: `${d.bankBalances.length} active accounts` },
    { label: 'Open Receivables (AR)', value: formatCurrency(d.kpis.receivablesOpen, t.currencyPrefix), meta: `Pending PDCR: ${formatCurrency(d.kpis.pendingPdcr, t.currencyPrefix)}` },
    { label: 'Open Supplier Bills (AP)', value: formatCurrency(d.kpis.payablesOpenBills, t.currencyPrefix), meta: `Net GL Creditors: ${formatCurrency(d.kpis.netCreditorsGl, t.currencyPrefix)}` },
    { label: 'FIFO + Landed Stock Value', value: formatCurrency(d.kpis.stockValuation, t.currencyPrefix), meta: `${d.kpis.atRiskLots} warranty-risk · ${d.kpis.lowStockCount} low stock` },
    { label: 'Revenue (Accrual)', value: formatCurrency(d.kpis.revenue, t.currencyPrefix), meta: `Expenses: ${formatCurrency(d.kpis.expenses, t.currencyPrefix)}` },
    { label: 'Net Profit', value: formatCurrency(d.kpis.netProfit, t.currencyPrefix), meta: `TB ${d.kpis.trialBalanceBalanced ? 'Balanced' : 'Check'}: ${formatCurrency(d.kpis.trialBalanceTotal, t.currencyPrefix)}` },
  ];

  return (
    <div className="space-y-6">
      <SectionHeader
        title={`Executive Dashboard — ${d.orgName}`}
        subtitle={`Live double-entry KPIs as of ${d.today} (${d.baseCurrency}). Switch between ERP Executive view and Easy Khata counter anytime.`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Badge color={d.kpis.trialBalanceBalanced ? 'emerald' : 'rose'}>
              <CheckCircle2 className="size-3.5" /> TB {d.kpis.trialBalanceBalanced ? 'Balanced' : 'Out of Balance'}
            </Badge>
            <Button size="xs" variant="outline" onClick={() => onNavigate('khata')}>
              <Wallet className="size-3.5" /> Easy Khata Lens
            </Button>
            <Button size="xs" variant="dark" onClick={() => onNavigate('reports')}>
              <FileBarChart2 className="size-3.5" /> Run 413 Reports
            </Button>
          </div>
        }
      />

      <div className="flex flex-wrap items-center gap-1.5">
        {ROLE_VIEWS.map((rv) => (
          <Button
            key={rv.id}
            size="xs"
            variant={roleView === rv.id ? 'dark' : 'outline'}
            onClick={() => setRoleView(rv.id)}
          >
            {rv.label}
          </Button>
        ))}
        {d.kpis.atRiskLots > 0 && (
          <button
            type="button"
            onClick={() => onNavigate('warranty')}
            className="ms-auto inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-rose-500/20 bg-rose-500/10 px-2.5 py-1 text-xs font-semibold text-rose-700 dark:text-rose-300"
          >
            <ShieldAlert className="size-3.5" /> {d.kpis.atRiskLots} shelf-warranty lots need action
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {kpiCards.map((card) => (
          <div key={card.label} className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900/60">
            <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">{card.label}</p>
            <p className="font-mono-num mt-1.5 text-xl font-semibold text-zinc-950 dark:text-white">{card.value}</p>
            <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">{card.meta}</p>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <DashboardAgingCard
          title="Aged Receivables (Debtors)"
          subtitle="Unpaid sales invoices bucketed by due date"
          currencyPrefix={t.currencyPrefix}
          aging={d.aging.receivables}
          tone="emerald"
        />
        <DashboardAgingCard
          title="Aged Payables (Open Supplier Bills)"
          subtitle="Open supplier bills separated from net GL trade creditors"
          currencyPrefix={t.currencyPrefix}
          aging={d.aging.payables}
          tone="rose"
        />
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900/60">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-zinc-950 dark:text-white">Bank & Cash Accounts</h3>
            <Button size="xs" variant="outline" onClick={() => onNavigate('banking')}>
              Banking <ArrowRight className="size-3" />
            </Button>
          </div>
          <div className="mt-3 divide-y divide-zinc-950/5 dark:divide-white/5">
            {d.bankBalances.map((b) => (
              <div key={b.code} className="flex items-center justify-between py-2 text-xs">
                <span className="truncate font-medium text-zinc-700 dark:text-zinc-200">{b.code} · {b.name}</span>
                <span className="font-mono-num font-semibold text-zinc-950 dark:text-white">{formatCurrency(b.balance, t.currencyPrefix)}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900/60">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-zinc-950 dark:text-white">Division Realized vs Open AR</h3>
            <Button size="xs" variant="outline" onClick={() => onNavigate('khata')}>
              Khata <ArrowRight className="size-3" />
            </Button>
          </div>
          <div className="mt-3 divide-y divide-zinc-950/5 dark:divide-white/5">
            {d.unitSummary.map((u) => (
              <div key={u.id} className="flex items-center justify-between py-2 text-xs">
                <span className="font-medium text-zinc-700 dark:text-zinc-200">{u.name}</span>
                <div className="font-mono-num text-end">
                  <p className="font-semibold text-emerald-600 dark:text-emerald-400">+{formatCurrency(u.collected, '')}</p>
                  <p className="text-[11px] text-zinc-500">AR {formatCurrency(u.receivable, '')}</p>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900/60">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-zinc-950 dark:text-white">Top Open Receivables</h3>
            <Button size="xs" variant="outline" onClick={() => onNavigate('sales-pipeline')}>
              Sales <ArrowRight className="size-3" />
            </Button>
          </div>
          <div className="mt-3 divide-y divide-zinc-950/5 dark:divide-white/5">
            {d.topOverdueDebtors.length === 0 ? (
              <p className="py-4 text-center text-xs text-zinc-500">All customer invoices settled.</p>
            ) : (
              d.topOverdueDebtors.map((inv) => (
                <div key={inv.invoiceNumber} className="flex items-center justify-between py-2 text-xs">
                  <div className="min-w-0">
                    <p className="truncate font-medium text-zinc-900 dark:text-white">{inv.customerName}</p>
                    <p className="text-[11px] text-zinc-500">{inv.invoiceNumber} · due {inv.dueDate}</p>
                  </div>
                  <span className="font-mono-num font-semibold text-zinc-950 dark:text-white">
                    {formatCurrency(inv.balanceDue, t.currencyPrefix)}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
