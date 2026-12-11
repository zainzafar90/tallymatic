import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { formatDisplayDate, type DisplayDateFormat } from '../../app/format-date';
import { useLocale } from '../../app/locale-context';
import { Badge, type BadgeColor } from '../../components/ui/badge';
import { useDateFormat } from '../../components/ui/date-text';
import { TableContainer } from '../../components/ui/table-container';
import type { LotSeverity } from '../khata/khata.types';
import type { ShelfWarrantyLotItem } from './shelf-warranty.types';

export interface LotWarrantyTableProps {
  lots: ShelfWarrantyLotItem[];
}

const SEVERITY_COLOR: Record<LotSeverity, BadgeColor> = {
  expired: 'rose',
  critical_7d: 'amber',
  warning_15d: 'amber',
  watch_30d: 'sky',
  healthy: 'emerald',
};

function formatDeadlineLabel(lot: ShelfWarrantyLotItem, t: TFunction<'warranty'>, dateFormat: DisplayDateFormat): string {
  if (lot.severity === 'expired') {
    return t('lots.deadlineExpired', { days: Math.abs(lot.supplierDaysRemaining ?? 0) });
  }

  return t('lots.deadlineLeft', { days: lot.supplierDaysRemaining, date: formatDisplayDate(lot.supplierWarrantyUntil, dateFormat) });
}

export function LotWarrantyTable({ lots }: LotWarrantyTableProps) {
  const { currencyPrefix } = useLocale();
  const dateFormat = useDateFormat();
  const { t } = useTranslation(['warranty', 'common']);

  return (
    <TableContainer>
      <table className="w-full text-start text-sm">
        <thead className="border-b border-zinc-950/10 bg-zinc-50 text-xs font-medium uppercase tracking-wider text-zinc-500 dark:border-white/10 dark:bg-white/[3%] dark:text-zinc-400">
          <tr>
            <th className="whitespace-nowrap px-4 py-3">{t('lots.columns.lot')}</th>
            <th className="whitespace-nowrap px-4 py-3">{t('lots.columns.productDivision')}</th>
            <th className="whitespace-nowrap px-4 py-3">{t('common:fields.supplier')}</th>
            <th className="whitespace-nowrap px-4 py-3 text-end">{t('lots.columns.qtyValue')}</th>
            <th className="whitespace-nowrap px-4 py-3">{t('lots.columns.shelfWarranty')}</th>
            <th className="whitespace-nowrap px-4 py-3">{t('lots.columns.ifSoldToday')}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
          {lots.map((lot) => (
            <tr key={lot.id} className="hover:bg-zinc-950/[2.5%] dark:hover:bg-white/[3%]">
              <td className="px-4 py-3.5 font-mono-num text-xs font-semibold text-zinc-950 dark:text-white">
                {lot.lotCode}
              </td>
              <td className="px-4 py-3.5">
                <p className="font-semibold text-zinc-950 dark:text-white">{lot.productName}</p>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  {t('lots.received', { unit: lot.businessUnitName, date: formatDisplayDate(lot.receivedDate, dateFormat) })}
                  {lot.shelfExpiryDate ? t('lots.physicalExpiry', { date: formatDisplayDate(lot.shelfExpiryDate, dateFormat) }) : ''}
                </p>
              </td>
              <td className="px-4 py-3.5 text-xs text-zinc-600 dark:text-zinc-300">{lot.supplierName}</td>
              <td className="px-4 py-3.5 text-end font-mono-num text-xs">
                <p className="font-semibold text-zinc-950 dark:text-white">{t('lots.units', { count: lot.qtyRemaining })}</p>
                <p className="text-zinc-500 dark:text-zinc-400">
                  {formatDisplayCurrency(lot.stockValue, currencyPrefix)}
                </p>
              </td>
              <td className="px-4 py-3.5">
                {lot.supplierWarrantyUntil ? (
                  <Badge color={SEVERITY_COLOR[lot.severity]} className="font-mono-num">
                    {formatDeadlineLabel(lot, t, dateFormat)}
                  </Badge>
                ) : (
                  <span className="text-xs text-zinc-500 dark:text-zinc-400">{t('lots.noneConfigured')}</span>
                )}
              </td>
              <td className="px-4 py-3.5 text-xs whitespace-normal">
                {lot.ifSoldTodayClaimExpiresAt ? (
                  <span className="font-medium text-emerald-600 dark:text-emerald-400">
                    {t('lots.validUntil', { date: formatDisplayDate(lot.ifSoldTodayClaimExpiresAt, dateFormat) })}
                  </span>
                ) : (
                  <span className="font-semibold text-rose-600 dark:text-rose-400">
                    {t('lots.noWarranty')}
                  </span>
                )}
                {lot.ifSoldTodayWarning && (
                  <p className="mt-0.5 max-w-[34ch] text-xs text-amber-700 dark:text-amber-300">
                    {lot.ifSoldTodayWarning}
                  </p>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableContainer>
  );
}
