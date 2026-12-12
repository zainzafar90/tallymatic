import { useTranslation } from 'react-i18next';
import type { ParseKeys } from 'i18next';
import { CheckCircle2, ShieldAlert } from 'lucide-react';
import { BranchFilterSelect } from '../../app/branch-filter-select';
import { Badge } from '../../components/ui/badge';
import { DateText } from '../../components/ui/date-text';
import { Select } from '../../components/ui/select';
import type { NavigateFn } from '../../app/nav-items';
import type { DashboardOverviewResponse, DashboardPeriod } from './dashboard.api';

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

interface HeaderProps {
  d: DashboardOverviewResponse;
  onNavigate: NavigateFn;
  branchId: string;
  setBranchId: (id: string) => void;
  period: DashboardPeriod;
  onPeriod: (period: string) => void;
}

export function dashboardPeriod(raw: string) {
  return PERIOD_OPTIONS.find(option => option.id === raw)?.id ?? 'fy';
}

export function DashboardHeader({ d, onNavigate, branchId, setBranchId, period, onPeriod }: HeaderProps) {
  const { t } = useTranslation('dashboard');
  const pendingCheques = (d.kpis.pendingPdcr ?? 0) + (d.kpis.pendingPdcp ?? 0);

  return (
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
          onChange={onPeriod}
        />
      </div>
    </div>
  );
}
