import { ChevronRight, Search } from 'lucide-react';
import { formatCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import { cn } from '../../components/ui/cn';
import { Input } from '../../components/ui/input';
import type { CustomerKhataView } from './khata.types';

export interface PartyListProps {
  customers: CustomerKhataView[];
  selectedId: string;
  searchQuery: string;
  onSearchChange: (value: string) => void;
  onSelectCustomer: (customerId: string) => void;
}

export function PartyList({
  customers,
  selectedId,
  searchQuery,
  onSearchChange,
  onSelectCustomer,
}: PartyListProps) {
  const { t } = useLocale();

  return (
    <aside className="space-y-3 lg:col-span-4">
      <div className="relative">
        <Search className="pointer-events-none absolute start-3 top-3 size-4 text-zinc-400 sm:top-2.5" />
        <Input
          type="text"
          value={searchQuery}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder={t.searchParties}
          className="ps-9"
        />
      </div>

      <div className="divide-y divide-zinc-950/5 overflow-hidden rounded-xl border border-zinc-950/10 bg-white dark:divide-white/5 dark:border-white/10 dark:bg-zinc-900/60">
        {customers.map((customer) => {
          const isSelected = customer.id === selectedId;
          const balanceCaption =
            customer.openReceivable > 0 ? t.youWillGetShort : t.settled;

          return (
            <button
              key={customer.id}
              type="button"
              onClick={() => onSelectCustomer(customer.id)}
              className={cn(
                'w-full cursor-pointer px-4 py-4 text-start transition-colors sm:py-3.5',
                isSelected
                  ? 'bg-emerald-500/8 dark:bg-emerald-500/12'
                  : 'hover:bg-zinc-950/[2.5%] dark:hover:bg-white/[4%]'
              )}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-base/6 font-semibold text-zinc-950 sm:text-sm/5 dark:text-white">
                    {customer.businessName}
                  </p>
                  <p className="mt-0.5 truncate text-xs/5 text-zinc-500 dark:text-zinc-400">
                    {customer.accountNumber} · {customer.phone}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1.5 text-end">
                  <div>
                    <p className="font-mono-num text-base/6 font-semibold text-emerald-600 sm:text-sm/5 dark:text-emerald-400">
                      {formatCurrency(customer.openReceivable, t.currencyPrefix)}
                    </p>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">{balanceCaption}</p>
                  </div>
                  <ChevronRight className="size-4 text-zinc-400 lg:hidden rtl:rotate-180" />
                </div>
              </div>

              {customer.openByUnit.length > 0 && (
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  {customer.openByUnit.map((unit) => (
                    <span
                      key={unit.unitId}
                      className="inline-flex items-center gap-1.5 rounded-md bg-zinc-950/5 px-2 py-0.5 text-xs font-medium text-zinc-700 dark:bg-white/8 dark:text-zinc-300"
                    >
                      <span
                        className="size-1.5 rounded-full"
                        style={{ backgroundColor: unit.colorHex }}
                      />
                      {unit.unitName}:{' '}
                      <span className="font-mono-num">{unit.remaining.toLocaleString()}</span>
                    </span>
                  ))}
                </div>
              )}
            </button>
          );
        })}
      </div>
    </aside>
  );
}
