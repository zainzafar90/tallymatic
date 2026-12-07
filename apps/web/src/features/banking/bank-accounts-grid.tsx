import { Pencil } from 'lucide-react';
import { formatCurrency } from '../../app/format-currency';
import { Badge } from '../../components/ui/badge';
import type { BankBalanceDto } from './banking.types';

export interface BankAccountsGridProps {
  accounts: BankBalanceDto[];
  currencyPrefix: string;
  onEdit: (acct: BankBalanceDto) => void;
}

function balanceToneClass(balance: number): string {
  if (balance < 0) {
    return 'text-rose-600 dark:text-rose-400';
  }

  if (balance === 0) {
    return 'text-zinc-700 dark:text-zinc-300';
  }

  return 'text-emerald-600 dark:text-emerald-400';
}

export function BankAccountsGrid({ accounts, currencyPrefix, onEdit }: BankAccountsGridProps) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {accounts.map((acct) => {
        const defaultLabel = acct.code === '230901' ? 'Physical Cashbox' : 'Bank Account';

        return (
          <div
            key={acct.id}
            className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="font-mono-num text-xs text-zinc-500 dark:text-zinc-400">{acct.code}</p>
                <p className="truncate text-sm font-semibold text-zinc-950 dark:text-white">{acct.name}</p>
              </div>
              <button
                type="button"
                aria-label={`Edit ${acct.name}`}
                onClick={() => onEdit(acct)}
                className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-zinc-400 hover:bg-zinc-950/5 hover:text-zinc-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 dark:hover:bg-white/10 dark:hover:text-white"
              >
                <Pencil className="size-3.5" />
              </button>
            </div>
            <p className={`mt-2 font-mono-num text-lg font-bold ${balanceToneClass(acct.balance)}`}>
              {formatCurrency(acct.balance, currencyPrefix)}
            </p>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-1 text-[11px] text-zinc-500 dark:text-zinc-400">
              <span className="truncate">{acct.bankName || defaultLabel}</span>
              <Badge color={acct.allowOverdraft ? 'amber' : 'zinc'}>
                {acct.allowOverdraft ? 'Overdraft On' : 'Cash Guard'}
              </Badge>
            </div>
          </div>
        );
      })}
    </div>
  );
}
