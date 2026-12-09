import { useTranslation } from 'react-i18next';
import type { AppSection } from '../../app/nav-items';
import type { DashboardOverviewResponse } from './dashboard.api';

export interface DashboardAttentionRowProps {
  kpis: DashboardOverviewResponse['kpis'];
  offlineCount: number;
  onOpen: (section: AppSection) => void;
}

export function DashboardAttentionRow({ kpis, offlineCount, onOpen }: DashboardAttentionRowProps) {
  const { t } = useTranslation('dashboard');
  const items: Array<{ key: string; count: number; text: string; section: AppSection }> = [
    { key: 'overdue', count: kpis.overdueCustomersCount, text: t('attention.overdueCustomers', { count: kpis.overdueCustomersCount }), section: 'khata' },
    { key: 'claims', count: kpis.openClaimsCount ?? 0, text: t('attention.claimsDue', { count: kpis.openClaimsCount ?? 0 }), section: 'warranty' },
    { key: 'offline', count: offlineCount, text: t('attention.offlineSales', { count: offlineCount }), section: 'pos' },
    { key: 'approvals', count: kpis.pendingApprovalsCount ?? 0, text: t('attention.approvals', { count: kpis.pendingApprovalsCount ?? 0 }), section: 'governance' },
  ];
  const active = items.filter((item) => item.count > 0);

  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <span className="font-semibold text-zinc-700 dark:text-zinc-200">{t('attention.title')}</span>
      {active.length === 0 && <span className="text-zinc-500 dark:text-zinc-400">{t('attention.allClear')}</span>}
      {active.map((item) => (
        <button
          key={item.key}
          type="button"
          onClick={() => onOpen(item.section)}
          className="inline-flex h-7 cursor-pointer items-center rounded-lg border border-amber-500/20 bg-amber-500/10 px-2.5 font-medium text-amber-800 dark:text-amber-300"
        >
          {item.text}
        </button>
      ))}
    </div>
  );
}
