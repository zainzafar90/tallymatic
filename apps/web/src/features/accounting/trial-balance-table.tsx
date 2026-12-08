import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import { TableContainer } from '../../components/ui/table-container';
import type { AccountingBasis, AccountingStatementsResponse } from './accounting.types';

export interface TrialBalanceTableProps {
  basis: AccountingBasis;
  trialBalance: AccountingStatementsResponse['trialBalance'];
}

export function TrialBalanceTable({ basis, trialBalance }: TrialBalanceTableProps) {
  const { t } = useTranslation(['accounting', 'common']);
  const { currencyPrefix } = useLocale();

  return (
    <TableContainer className="lg:col-span-7">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-950/10 bg-zinc-50 px-4 py-3 dark:border-white/10 dark:bg-white/[3%]">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
          {t('trial.title', { basis: t(`page.${basis}`) })}
        </h3>
        <span className="font-mono-num text-xs font-semibold text-zinc-900 dark:text-zinc-200">
          {t('trial.totals', {
            debit: formatDisplayCurrency(trialBalance.totalClosingDebit, currencyPrefix),
            credit: formatDisplayCurrency(trialBalance.totalClosingCredit, currencyPrefix),
          })}
        </span>
      </div>
      <table className="w-full text-start text-xs">
        <thead className="border-b border-zinc-950/10 text-zinc-500 dark:border-white/10 dark:text-zinc-400">
          <tr>
            <th className="whitespace-nowrap px-3 py-2.5">{t('common:fields.code')}</th>
            <th className="px-3 py-2.5">{t('common:fields.account')}</th>
            <th className="whitespace-nowrap px-3 py-2.5 text-end">{t('common:fields.debit')}</th>
            <th className="whitespace-nowrap px-3 py-2.5 text-end">{t('common:fields.credit')}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
          {trialBalance.rows.map((row) => (
            <tr key={row.accountCode} className="hover:bg-zinc-950/[2.5%] dark:hover:bg-white/[3%]">
              <td className="px-3 py-2.5 font-mono-num text-zinc-500 dark:text-zinc-400">
                {row.accountCode}
              </td>
              <td className="whitespace-normal px-3 py-2.5 font-medium text-zinc-950 dark:text-white">
                {row.accountName}
              </td>
              <td className="px-3 py-2.5 text-end font-mono-num text-zinc-900 dark:text-zinc-200">
                {row.netDebit > 0 ? formatDisplayCurrency(row.netDebit, currencyPrefix) : '—'}
              </td>
              <td className="px-3 py-2.5 text-end font-mono-num text-zinc-900 dark:text-zinc-200">
                {row.netCredit > 0 ? formatDisplayCurrency(row.netCredit, currencyPrefix) : '—'}
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot className="border-t-2 border-zinc-950/10 bg-zinc-50 font-mono-num font-semibold text-zinc-950 dark:border-white/15 dark:bg-white/[4%] dark:text-white">
          <tr>
            <td colSpan={2} className="px-3 py-2.5">
              {t('common:fields.total')}
            </td>
            <td className="px-3 py-2.5 text-end">
              {formatDisplayCurrency(trialBalance.totalClosingDebit, currencyPrefix)}
            </td>
            <td className="px-3 py-2.5 text-end">
              {formatDisplayCurrency(trialBalance.totalClosingCredit, currencyPrefix)}
            </td>
          </tr>
        </tfoot>
      </table>
    </TableContainer>
  );
}
