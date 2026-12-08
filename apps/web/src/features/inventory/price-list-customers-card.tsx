import { useTranslation } from 'react-i18next';
import type { PriceListsOverviewResponse } from './price-lists.api';

export interface PriceListCustomersCardProps {
  customers: PriceListsOverviewResponse['customers'];
  assignedIds: Set<string>;
  isPending: boolean;
  onToggle: (customerId: string) => void;
}

export function PriceListCustomersCard({ customers, assignedIds, isPending, onToggle }: PriceListCustomersCardProps) {
  const { t } = useTranslation('inventory');

  return (
    <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900/60">
      <h3 className="mb-3 text-sm font-semibold text-zinc-950 dark:text-white">{t('priceLists.assignedHeading')}</h3>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {customers.map((c) => (
          <label key={c.id} className="flex cursor-pointer items-center justify-between rounded-lg border border-zinc-950/5 px-3 py-2 text-xs hover:bg-zinc-950/[2%] dark:border-white/5 dark:hover:bg-white/[3%]">
            <span className="truncate font-medium text-zinc-800 dark:text-zinc-200">{c.name} ({c.accountNumber})</span>
            <input
              type="checkbox"
              checked={assignedIds.has(c.id)}
              disabled={isPending}
              onChange={() => onToggle(c.id)}
              className="size-4 cursor-pointer accent-emerald-600"
            />
          </label>
        ))}
      </div>
    </div>
  );
}
