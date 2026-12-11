import { useTranslation } from 'react-i18next';
import { formatCurrency, formatDisplayCurrency } from '../../app/format-currency';
import { Badge } from '../../components/ui/badge';
import { DateText } from '../../components/ui/date-text';
import { TableContainer } from '../../components/ui/table-container';

export interface SupplierStatementRowDto {
  date: string;
  docType: string;
  details: string;
  voucherNo: string;
  reference: string;
  notes?: string;
  debit: number;
  credit: number;
  balance: number;
}

export interface SupplierStatementTableProps {
  fromDate: string;
  broughtForward: number;
  rows: SupplierStatementRowDto[];
  hasData: boolean;
  isPending: boolean;
  currencyPrefix: string;
}

export function SupplierStatementTable({
  fromDate,
  broughtForward,
  rows,
  hasData,
  isPending,
  currencyPrefix,
}: SupplierStatementTableProps) {
  const { t } = useTranslation(['purchases', 'common']);

  return (
    <TableContainer stickyHeader>
      <table className="w-full text-start text-xs">
        <thead className="text-[11px] font-semibold uppercase text-zinc-500 dark:text-zinc-400">
          <tr>
            <th className="whitespace-nowrap px-3 py-2.5 text-start">{t('common:fields.date')}</th>
            <th className="whitespace-nowrap px-3 py-2.5 text-start">{t('statement.columns.voucher')}</th>
            <th className="px-3 py-2.5 text-start">{t('statement.columns.details')}</th>
            <th className="whitespace-nowrap px-3 py-2.5 text-end">{t('statement.columns.debit')}</th>
            <th className="whitespace-nowrap px-3 py-2.5 text-end">{t('statement.columns.credit')}</th>
            <th className="whitespace-nowrap px-3 py-2.5 text-end">{t('common:fields.balance')}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
          {isPending && !hasData && (
            <tr>
              <td colSpan={6} className="px-3 py-6 text-center text-zinc-500">{t('statement.loadingLines')}</td>
            </tr>
          )}
          {hasData && (fromDate || broughtForward !== 0) && (
            <tr className="bg-zinc-50/50 font-medium dark:bg-white/[2%]">
              <td className="font-mono-num whitespace-nowrap px-3 py-2 text-zinc-500">{fromDate ? <DateText value={fromDate} /> : '—'}</td>
              <td className="whitespace-nowrap px-3 py-2 text-zinc-500">{t('statement.bf')}</td>
              <td className="px-3 py-2 text-zinc-600 dark:text-zinc-300">{t('statement.broughtForward')}</td>
              <td className="whitespace-nowrap px-3 py-2 text-end text-zinc-400">—</td>
              <td className="whitespace-nowrap px-3 py-2 text-end text-zinc-400">—</td>
              <td className="font-mono-num whitespace-nowrap px-3 py-2 text-end font-semibold">
                {formatDisplayCurrency(broughtForward, currencyPrefix)}
              </td>
            </tr>
          )}
          {(!isPending || hasData) && rows.length === 0 && (
            <tr>
              <td colSpan={6} className="px-3 py-6 text-center text-zinc-500">{t('statement.empty')}</td>
            </tr>
          )}
          {rows.map((row, idx) => (
            <tr key={`${row.voucherNo}-${idx}`} className="align-top">
              <td className="font-mono-num whitespace-nowrap px-3 py-2 text-zinc-500"><DateText value={row.date} /></td>
              <td className="font-mono-num whitespace-nowrap px-3 py-2 font-semibold">
                <Badge color="zinc" className="me-1.5 px-1 py-0 text-[10px]">{row.docType}</Badge>
                {row.voucherNo}
              </td>
              <td className="px-3 py-2 text-zinc-700 dark:text-zinc-200">
                <p>{row.details || row.reference || '—'}</p>
                {row.notes && <p className="mt-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">{row.notes}</p>}
              </td>
              <td className="font-mono-num whitespace-nowrap px-3 py-2 text-end text-emerald-700 dark:text-emerald-400">
                {row.debit > 0 ? formatCurrency(row.debit, '') : '—'}
              </td>
              <td className="font-mono-num whitespace-nowrap px-3 py-2 text-end text-rose-600 dark:text-rose-400">
                {row.credit > 0 ? formatCurrency(row.credit, '') : '—'}
              </td>
              <td className="font-mono-num whitespace-nowrap px-3 py-2 text-end font-semibold">
                {formatDisplayCurrency(row.balance, currencyPrefix)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableContainer>
  );
}
