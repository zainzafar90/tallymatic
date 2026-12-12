import { useTranslation } from 'react-i18next';
import { reconciliationMoney } from './reconciliation-amounts';
import { formatDisplayDate } from '../../app/format-date';
import { DateText, useDateFormat } from '../../components/ui/date-text';
import { TableContainer } from '../../components/ui/table-container';
import type { BankReconciliationWorkspaceDto } from './banking.types';
import { bankVoucherLabel } from './banking-voucher-types';

export interface BankReconciliationTableProps {
  digits: number;
  filtered: boolean;
  lines: BankReconciliationWorkspaceDto['unreconciledLines'];
  selectedIds: string[];
  statementDate: string;
  currencyPrefix: string;
  onToggleLine: (id: string) => void;
  onToggleAll: () => void;
}

export function BankReconciliationTable({
  digits, lines, filtered,
  selectedIds,
  statementDate,
  currencyPrefix,
  onToggleLine,
  onToggleAll,
}: BankReconciliationTableProps) {
  const { t } = useTranslation(['banking', 'common']);
  const dateFormat = useDateFormat();
  const selectedSet = new Set(selectedIds);

  return (
  <TableContainer>
    <table className="min-w-full divide-y divide-zinc-950/10 text-xs dark:divide-white/10">
      <thead className="bg-zinc-50 uppercase text-zinc-500 dark:bg-white/5 dark:text-zinc-400">
        <tr>
          <th className="w-10 px-3 py-2.5 text-center">
            <input
              type="checkbox"
              disabled={!lines.length}
              aria-label={t('banking:reconcile.allVisible')}
              checked={lines.length > 0 && selectedIds.length === lines.length}
              onChange={onToggleAll}
              className="size-4 accent-emerald-600"
            />
          </th>
          <th className="px-3 py-2.5 text-start">{t('common:fields.date')}</th>
          <th className="px-3 py-2.5 text-start">{t('banking:columns.typeNumber')}</th>
          <th className="px-3 py-2.5 text-start">{t('common:fields.description')}</th>
          <th className="px-3 py-2.5 text-end">{t('banking:columns.moneyIn')}</th>
          <th className="px-3 py-2.5 text-end">{t('banking:columns.moneyOut')}</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
        {lines.length === 0 ? (
          <tr>
            <td colSpan={6} className="px-4 py-8 text-center text-zinc-500">
              {filtered ? t('banking:reconcile.noMatch') : t('banking:reconcile.allReconciled', { date: formatDisplayDate(statementDate, dateFormat) })}
            </td>
          </tr>
        ) : (
          lines.map((line) => (
            <tr key={line.id} className="hover:bg-zinc-50 dark:hover:bg-white/5">
              <td className="px-3 py-2 text-center">
                <input
                  type="checkbox"
                  aria-label={line.voucherNo}
                  checked={selectedSet.has(line.id)}
                  onChange={() => onToggleLine(line.id)}
                  className="size-4 accent-emerald-600"
                />
              </td>
              <td className="whitespace-nowrap px-3 py-2 font-mono-num text-zinc-500"><DateText value={line.entryDate} /></td>
              <td className="px-3 py-2 font-medium text-zinc-900 dark:text-zinc-100">
                {bankVoucherLabel((key) => t(`banking:${key}`), line.voucherType, line.typeLabel)} <span className="font-mono-num text-zinc-400">{line.voucherNo}</span>
              </td>
              <td className="max-w-xs truncate px-3 py-2 text-zinc-600 dark:text-zinc-300">{line.description}</td>
              <td className="whitespace-nowrap px-3 py-2 text-end font-mono-num text-emerald-600">
                {line.moneyIn > 0 ? reconciliationMoney(BigInt(line.moneyInMinor), currencyPrefix, digits) : '—'}
              </td>
              <td className="whitespace-nowrap px-3 py-2 text-end font-mono-num text-rose-600">
                {line.moneyOut > 0 ? reconciliationMoney(BigInt(line.moneyOutMinor), currencyPrefix, digits) : '—'}
              </td>
            </tr>
          ))
        )}
      </tbody>
    </table>
  </TableContainer>
  );
}
