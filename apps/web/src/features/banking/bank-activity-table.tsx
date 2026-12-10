import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { DateText } from '../../components/ui/date-text';
import { TableContainer } from '../../components/ui/table-container';
import type { BankActivityRowDto } from './banking.types';
import { voucherTypeKey } from './banking-voucher-types';

export interface BankActivityTableProps {
  rows: BankActivityRowDto[];
  currencyPrefix: string;
}

export function BankActivityTable({ rows, currencyPrefix }: BankActivityTableProps) {
  const { t } = useTranslation(['banking', 'common']);

  return (
    <div className="space-y-2">
      <h2 className="text-sm font-semibold text-zinc-950 dark:text-white">{t('banking:activity.title')}</h2>
      <TableContainer>
        <table className="min-w-full divide-y divide-zinc-950/10 text-xs dark:divide-white/10">
          <thead className="bg-zinc-50 uppercase text-zinc-500 dark:bg-white/5 dark:text-zinc-400">
            <tr>
              <th className="px-3 py-2.5 text-start">{t('common:fields.date')}</th>
              <th className="px-3 py-2.5 text-start">{t('common:fields.account')}</th>
              <th className="px-3 py-2.5 text-start">{t('banking:columns.typeNumber')}</th>
              <th className="px-3 py-2.5 text-start">{t('common:fields.description')}</th>
              <th className="px-3 py-2.5 text-end">{t('banking:columns.moneyIn')}</th>
              <th className="px-3 py-2.5 text-end">{t('banking:columns.moneyOut')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
            {rows.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-zinc-500">
                  {t('banking:activity.empty')}
                </td>
              </tr>
            ) : (
              rows.map((row) => {
                const typeKey = voucherTypeKey(row.voucherType);
                const isForeign = Boolean(row.currencyCode && row.currencyCode !== 'PKR');
                const rowPrefix = isForeign ? (row.currencyCode ?? currencyPrefix) : currencyPrefix;
                const inPrimary = isForeign && (row.moneyInTxn ?? 0) > 0 ? (row.moneyInTxn ?? 0) : row.moneyIn;
                const outPrimary = isForeign && (row.moneyOutTxn ?? 0) > 0 ? (row.moneyOutTxn ?? 0) : row.moneyOut;
                const showInSub = isForeign && (row.moneyInTxn ?? 0) > 0 && row.moneyIn > 0;
                const showOutSub = isForeign && (row.moneyOutTxn ?? 0) > 0 && row.moneyOut > 0;

                return (
                  <tr key={row.id}>
                    <td className="whitespace-nowrap px-3 py-2.5 font-mono-num text-zinc-500"><DateText value={row.entryDate} /></td>
                    <td className="px-3 py-2.5 font-medium text-zinc-900 dark:text-zinc-100">{row.bankAccountName}</td>
                    <td className="px-3 py-2.5">
                      <span className="font-medium text-zinc-900 dark:text-zinc-100">{typeKey ? t(`banking:${typeKey}`) : row.typeLabel}</span>
                      <span className="ms-1.5 font-mono-num text-zinc-400">{row.voucherNo}</span>
                    </td>
                    <td className="max-w-xs truncate px-3 py-2.5 text-zinc-600 dark:text-zinc-300">{row.description}</td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-end font-mono-num font-medium text-emerald-600 dark:text-emerald-400">
                      {inPrimary > 0 ? (
                        <>
                          <div>{formatDisplayCurrency(inPrimary, showInSub ? rowPrefix : currencyPrefix)}</div>
                          {showInSub && <div className="text-[10px] font-normal text-zinc-400">{formatDisplayCurrency(row.moneyIn, currencyPrefix)}</div>}
                        </>
                      ) : '—'}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-end font-mono-num font-medium text-rose-600 dark:text-rose-400">
                      {outPrimary > 0 ? (
                        <>
                          <div>{formatDisplayCurrency(outPrimary, showOutSub ? rowPrefix : currencyPrefix)}</div>
                          {showOutSub && <div className="text-[10px] font-normal text-zinc-400">{formatDisplayCurrency(row.moneyOut, currencyPrefix)}</div>}
                        </>
                      ) : '—'}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </TableContainer>
    </div>
  );
}
