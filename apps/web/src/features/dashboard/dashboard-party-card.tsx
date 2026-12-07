import { ArrowRight } from 'lucide-react';
import { formatCurrency } from '../../app/format-currency';
import { Button } from '../../components/ui/button';
import type { TopPartyRow } from './dashboard.api';

export interface DashboardPartyCardProps {
  title: string;
  actionLabel: string;
  emptyText: string;
  docNoun: string;
  currencyPrefix: string;
  rows: TopPartyRow[];
  onAction: () => void;
  onSelectParty?: (partyId: string) => void;
}

export function DashboardPartyCard({
  title,
  actionLabel,
  emptyText,
  docNoun,
  currencyPrefix,
  rows,
  onAction,
  onSelectParty,
}: DashboardPartyCardProps) {
  return (
    <div className="rounded-xl border border-zinc-950/10 bg-white p-5 dark:border-white/10 dark:bg-zinc-900/60">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-zinc-950 dark:text-white">{title}</h3>
        <Button size="xs" variant="outline" onClick={onAction}>
          {actionLabel} <ArrowRight className="size-3 rtl:rotate-180" />
        </Button>
      </div>
      <div className="mt-3 divide-y divide-zinc-950/5 dark:divide-white/5">
        {rows.length === 0 ? (
          <p className="py-4 text-center text-xs text-zinc-500">{emptyText}</p>
        ) : (
          rows.slice(0, 8).map((row) => (
            <button
              key={row.partyId}
              type="button"
              onClick={() => onSelectParty?.(row.partyId)}
              className="flex w-full cursor-pointer items-center justify-between rounded-md px-1.5 py-2 text-start text-xs transition hover:bg-zinc-950/[3%] dark:hover:bg-white/5"
            >
              <div className="min-w-0">
                <p className="truncate font-medium text-zinc-900 dark:text-white">{row.name}</p>
                <p className="text-[11px] text-zinc-500">
                  {row.openCount} open {docNoun}(s)
                </p>
              </div>
              <span className="font-mono-num font-semibold text-zinc-950 dark:text-white">
                {formatCurrency(row.balanceDue, currencyPrefix)}
              </span>
            </button>
          ))
        )}
      </div>
    </div>
  );
}
