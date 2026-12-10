import { BookOpen, CheckCircle2, Pencil } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import type { BankBalanceDto } from './banking.types';

export interface BankAccountsGridProps {
  accounts: BankBalanceDto[];
  currencyPrefix: string;
  onEdit: (acct: BankBalanceDto) => void;
  onViewLedger?: (acct: BankBalanceDto) => void;
  onReconcile?: (acct: BankBalanceDto) => void;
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

export function BankAccountsGrid({
  accounts,
  currencyPrefix,
  onEdit,
  onViewLedger,
  onReconcile,
}: BankAccountsGridProps) {
  const { t } = useTranslation('banking');

  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {accounts.map((acct) => {
        const defaultLabel = acct.code === '230901' ? t('accounts.cashRegister') : t('accounts.bankAccount');
        const subtitle = acct.bankName ? (
          <>
            {acct.bankName}
            {acct.bankAccountNo && (
              <>
                {' · '}
                <span dir="ltr">{acct.bankAccountNo}</span>
              </>
            )}
          </>
        ) : (
          defaultLabel
        );

        return (
          <div
            key={acct.id}
            className="flex flex-col justify-between rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900"
          >
            <div>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <p className="truncate text-sm font-semibold text-zinc-950 dark:text-white">{acct.name}</p>
                    {acct.currencyCode && acct.currencyCode !== 'PKR' && <Badge color="sky">{acct.currencyCode}</Badge>}
                  </div>
                  <p className="mt-0.5 truncate text-xs text-zinc-500 dark:text-zinc-400">{subtitle}</p>
                </div>
                <button
                  type="button"
                  aria-label={t('accounts.editAria', { name: acct.name })}
                  onClick={() => onEdit(acct)}
                  className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-zinc-400 hover:bg-zinc-950/5 hover:text-zinc-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 dark:hover:bg-white/10 dark:hover:text-white"
                >
                  <Pencil className="size-3.5" />
                </button>
              </div>
              {acct.currencyCode && acct.currencyCode !== 'PKR' ? (
                <div className="mt-3 space-y-0.5">
                  <p className={`font-mono-num text-xl font-bold ${balanceToneClass(acct.balanceTxn ?? 0)}`}>
                    {formatDisplayCurrency(acct.balanceTxn ?? 0, acct.currencyCode)}
                  </p>
                  <p className="font-mono-num text-xs text-zinc-500 dark:text-zinc-400">
                    ≈ {formatDisplayCurrency(acct.balance, currencyPrefix)}
                  </p>
                </div>
              ) : (
                <p className={`mt-3 font-mono-num text-xl font-bold ${balanceToneClass(acct.balance)}`}>
                  {formatDisplayCurrency(acct.balance, currencyPrefix)}
                </p>
              )}
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-zinc-950/5 pt-2.5 dark:border-white/10">
              <div className="flex items-center gap-1.5">
                <span className="font-mono-num text-[11px] text-zinc-400">{acct.code}</span>
                <Badge color={acct.allowOverdraft ? 'amber' : 'zinc'}>
                  {acct.allowOverdraft ? t('accounts.overdraftAllowed') : t('accounts.noOverdraft')}
                </Badge>
              </div>
              <div className="flex items-center gap-1">
                {onViewLedger && (
                  <Button size="xs" variant="outline" onClick={() => onViewLedger(acct)}>
                    <BookOpen className="size-3" />
                    <span>{t('accounts.statement')}</span>
                  </Button>
                )}
                {onReconcile && (
                  <Button size="xs" variant="outline" onClick={() => onReconcile(acct)}>
                    <CheckCircle2 className="size-3" />
                    <span>{t('accounts.reconcile')}</span>
                  </Button>
                )}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
