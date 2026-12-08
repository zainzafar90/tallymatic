import { ArrowRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { Button } from '../../components/ui/button';
import { cn } from '../../components/ui/cn';
import type { TopPartyRow } from './dashboard.api';

export interface DashboardPartyCardProps {
  title: string;
  actionLabel: string;
  emptyText: string;
  docKind: 'invoice' | 'bill';
  totalOpenBalance?: number;
  currencyPrefix: string;
  rows: TopPartyRow[];
  onAction: () => void;
  onSelectParty?: (partyId: string) => void;
}

export function DashboardPartyCard({
  title,
  actionLabel,
  emptyText,
  docKind,
  totalOpenBalance,
  currencyPrefix,
  rows,
  onAction,
  onSelectParty,
}: DashboardPartyCardProps) {
  const { t } = useTranslation('dashboard');
  const visible = rows.slice(0, 8);
  const maxBal = visible[0]?.balanceDue ?? 0;
  const topSum = visible.reduce((acc, r) => acc + Math.max(0, r.balanceDue), 0);
  const topPct = totalOpenBalance && totalOpenBalance > 0 ? Math.min(100, Math.round((topSum / totalOpenBalance) * 100)) : null;

  return (
    <div className="@container rounded-xl border border-zinc-950/10 bg-white p-5 dark:border-white/10 dark:bg-zinc-900/60">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <h3 className="truncate text-sm font-semibold text-zinc-950 dark:text-white">{title}</h3>
          {topPct !== null && visible.length > 0 && (
            <span className="font-mono-num shrink-0 rounded-md bg-zinc-950/[5%] px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-zinc-600 dark:bg-white/10 dark:text-zinc-300">
              {t('topShare', { count: visible.length, pct: topPct })}
            </span>
          )}
        </div>
        <Button size="xs" variant="outline" onClick={onAction}>
          {actionLabel} <ArrowRight className="size-3 rtl:rotate-180" />
        </Button>
      </div>
      <div className="mt-3 space-y-1">
        {visible.length === 0 ? (
          <p className="py-4 text-center text-xs text-zinc-500">{emptyText}</p>
        ) : (
          visible.map((row) => {
            const widthPct = maxBal > 0 ? Math.max(4, Math.round((row.balanceDue / maxBal) * 100)) : 0;
            const sharePct = totalOpenBalance && totalOpenBalance > 0 ? Math.round((row.balanceDue / totalOpenBalance) * 100) : null;

            return (
              <button
                key={row.partyId}
                type="button"
                onClick={() => onSelectParty?.(row.partyId)}
                className="relative flex w-full cursor-pointer items-center justify-between gap-3 overflow-hidden rounded-lg px-2.5 py-2 text-start text-xs hover:bg-zinc-950/[3%] dark:hover:bg-white/5"
              >
                <span
                  aria-hidden="true"
                  style={{ width: `${widthPct}%` }}
                  className={cn(
                    'pointer-events-none absolute inset-y-1 start-0 rounded-md',
                    docKind === 'invoice' ? 'bg-emerald-500/[7%] dark:bg-emerald-400/10' : 'bg-rose-500/[7%] dark:bg-rose-400/10'
                  )}
                />
                <div className="relative min-w-0">
                  <p className="truncate font-medium text-zinc-900 dark:text-white">{row.name}</p>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    {docKind === 'invoice' ? t('openInvoices', { count: row.openCount }) : t('openBills', { count: row.openCount })}
                    {sharePct !== null && sharePct > 0 ? ` · ${sharePct}%` : ''}
                  </p>
                </div>
                <span className="font-mono-num relative shrink-0 font-semibold tabular-nums text-zinc-950 dark:text-white">
                  {formatDisplayCurrency(row.balanceDue, currencyPrefix)}
                </span>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}
