import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import { DateText } from '../../components/ui/date-text';
import { PaginationBar } from '../../components/ui/pagination-bar';
import { TableContainer } from '../../components/ui/table-container';
import type { NominalActivityRowItem } from './accounting.types';

export interface NominalActivityTableProps {
  rows: NominalActivityRowItem[];
  total: number;
  page: number;
  pageSize: number;
  onPageChange: (next: number) => void;
}

export function NominalActivityTable({ rows, total, page, pageSize, onPageChange }: NominalActivityTableProps) {
  const { t } = useTranslation(['accounting', 'common']);
  const { currencyPrefix } = useLocale();

  return (
    <div className="space-y-2">
    <TableContainer>
      <div className="border-b border-zinc-950/10 bg-zinc-50 px-4 py-3 dark:border-white/10 dark:bg-white/[3%]">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
          {t('activity.title')}
        </h3>
      </div>
      <table className="w-full text-start text-xs">
        <thead className="border-b border-zinc-950/10 text-zinc-500 dark:border-white/10 dark:text-zinc-400">
          <tr>
            <th className="whitespace-nowrap px-4 py-2.5">{t('common:fields.date')}</th>
            <th className="whitespace-nowrap px-4 py-2.5">{t('activity.voucher')}</th>
            <th className="whitespace-nowrap px-4 py-2.5">{t('common:fields.account')}</th>
            <th className="whitespace-nowrap px-4 py-2.5">{t('common:fields.businessUnit')}</th>
            <th className="whitespace-nowrap px-4 py-2.5">{t('common:fields.description')}</th>
            <th className="whitespace-nowrap px-4 py-2.5 text-end">{t('common:fields.debit')}</th>
            <th className="whitespace-nowrap px-4 py-2.5 text-end">{t('common:fields.credit')}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
          {rows.map((row, idx) => (
            <tr
              key={`${row.entryId}-${row.accountCode}-${idx}`}
              className="hover:bg-zinc-950/[2.5%] dark:hover:bg-white/[3%]"
            >
              <td className="px-4 py-2.5 font-mono-num text-zinc-500 dark:text-zinc-400"><DateText value={row.date} /></td>
              <td className="px-4 py-2.5 font-mono-num font-semibold text-zinc-950 dark:text-white">
                {row.voucherNo}
              </td>
              <td className="px-4 py-2.5 text-zinc-900 dark:text-zinc-200">
                <span className="font-mono-num text-zinc-500 dark:text-zinc-400">{row.accountCode}</span>{' '}
                {row.accountName}
              </td>
              <td className="px-4 py-2.5 text-zinc-700 dark:text-zinc-300">{row.businessUnitName}</td>
              <td className="max-w-md whitespace-normal break-words px-4 py-2.5 text-zinc-500 dark:text-zinc-400">{row.description}</td>
              <td className="px-4 py-2.5 text-end font-mono-num text-zinc-900 dark:text-zinc-200">
                {row.debit > 0 ? formatDisplayCurrency(row.debit, currencyPrefix) : '—'}
              </td>
              <td className="px-4 py-2.5 text-end font-mono-num text-zinc-900 dark:text-zinc-200">
                {row.credit > 0 ? formatDisplayCurrency(row.credit, currencyPrefix) : '—'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableContainer>
    <PaginationBar page={page} pageSize={pageSize} total={total} onPageChange={onPageChange} />
    </div>
  );
}
