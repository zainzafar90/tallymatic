import { ChevronRight, Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import { cn } from '../../components/ui/cn';
import { Input } from '../../components/ui/input';
import type { CustomerKhataView } from './khata.types';

export interface PartyListProps {
  customers: CustomerKhataView[];
  selectedId: string;
  searchQuery: string;
  showZero: boolean;
  onSearchChange: (value: string) => void;
  onToggleZero: () => void;
  onSelectCustomer: (customerId: string) => void;
}

export function PartyList({
  customers,
  selectedId,
  searchQuery,
  showZero,
  onSearchChange,
  onToggleZero,
  onSelectCustomer,
}: PartyListProps) {
  const { t } = useTranslation('ledger');
  const { currencyPrefix } = useLocale();

  return (
    <aside className="space-y-2.5 lg:col-span-4">
      <div className="relative">
        <Search className="pointer-events-none absolute start-3 top-2.5 size-4 text-zinc-400" />
        <Input
          type="text"
          value={searchQuery}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder={t('searchParties')}
          hasLeadingIcon
        />
      </div>

      <button
        type="button"
        aria-pressed={showZero}
        onClick={onToggleZero}
        className={cn(
          'rounded-full border px-3 py-1 text-xs font-medium transition-colors',
          showZero
            ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
            : 'border-zinc-950/10 text-zinc-600 hover:bg-zinc-950/[2.5%] dark:border-white/10 dark:text-zinc-300'
        )}
      >
        {t('showZeroBalances')}
      </button>

      <div className="divide-y divide-zinc-950/5 overflow-hidden rounded-xl border border-zinc-950/10 bg-white dark:divide-white/5 dark:border-white/10 dark:bg-zinc-900/60">
        {customers.map((customer) => {
          const isSelected = customer.id === selectedId;
          const unitSummary = customer.openByUnit
            .map((u) => `${u.unitName} ${u.remaining.toLocaleString()}`)
            .join(' · ');

          return (
            <button
              key={customer.id}
              type="button"
              onClick={() => onSelectCustomer(customer.id)}
              className={cn(
                'w-full cursor-pointer px-3.5 py-3 text-start transition-colors',
                isSelected
                  ? 'bg-emerald-500/8 dark:bg-emerald-500/12'
                  : 'hover:bg-zinc-950/[2.5%] dark:hover:bg-white/[4%]'
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-zinc-950 dark:text-white">
                    {customer.businessName}
                  </p>
                  <p className="mt-0.5 truncate text-xs text-zinc-500 dark:text-zinc-400">
                    {unitSummary || `${customer.accountNumber} · ${customer.phone}`}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1.5 text-end">
                  <p
                    className={cn(
                      'font-mono-num text-sm font-semibold',
                      customer.openReceivable > 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-zinc-500 dark:text-zinc-400'
                    )}
                  >
                    {formatDisplayCurrency(customer.openReceivable, currencyPrefix)}
                  </p>
                  <ChevronRight className="size-4 text-zinc-400 lg:hidden rtl:rotate-180" />
                </div>
              </div>
            </button>
          );
        })}
      </div>
    </aside>
  );
}
