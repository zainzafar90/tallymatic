import { formatCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import { Badge, type BadgeColor } from '../../components/ui/badge';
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

function formatDeadlineLabel(lot: ShelfWarrantyLotItem): string {
  if (lot.severity === 'expired') {
    return `EXPIRED (${Math.abs(lot.supplierDaysRemaining ?? 0)}d ago)`;
  }

  return `${lot.supplierDaysRemaining}d left (${lot.supplierWarrantyUntil})`;
}

export function LotWarrantyTable({ lots }: LotWarrantyTableProps) {
  const { t } = useLocale();

  return (
    <TableContainer>
      <table className="w-full text-start text-sm">
        <thead className="border-b border-zinc-950/10 bg-zinc-50 text-xs font-medium uppercase tracking-wider text-zinc-500 dark:border-white/10 dark:bg-white/[3%] dark:text-zinc-400">
          <tr>
            <th className="whitespace-nowrap px-4 py-3">Lot / Stamp</th>
            <th className="whitespace-nowrap px-4 py-3">Product & Division</th>
            <th className="whitespace-nowrap px-4 py-3">Supplier</th>
            <th className="whitespace-nowrap px-4 py-3 text-end">Qty / Value</th>
            <th className="whitespace-nowrap px-4 py-3">Supplier Shelf-Warranty</th>
            <th className="whitespace-nowrap px-4 py-3">If Sold Today</th>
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
                  {lot.businessUnitName} · Recv {lot.receivedDate}
                  {lot.shelfExpiryDate ? ` · Phys Exp ${lot.shelfExpiryDate}` : ''}
                </p>
              </td>
              <td className="px-4 py-3.5 text-xs text-zinc-600 dark:text-zinc-300">{lot.supplierName}</td>
              <td className="px-4 py-3.5 text-end font-mono-num text-xs">
                <p className="font-semibold text-zinc-950 dark:text-white">{lot.qtyRemaining} units</p>
                <p className="text-zinc-500 dark:text-zinc-400">
                  {formatCurrency(lot.stockValue, t.currencyPrefix)}
                </p>
              </td>
              <td className="px-4 py-3.5">
                {lot.supplierWarrantyUntil ? (
                  <Badge color={SEVERITY_COLOR[lot.severity]} className="font-mono-num">
                    {formatDeadlineLabel(lot)}
                  </Badge>
                ) : (
                  <span className="text-xs text-zinc-500 dark:text-zinc-400">None configured</span>
                )}
              </td>
              <td className="px-4 py-3.5 text-xs whitespace-normal">
                {lot.ifSoldTodayClaimExpiresAt ? (
                  <span className="font-medium text-emerald-600 dark:text-emerald-400">
                    Valid until {lot.ifSoldTodayClaimExpiresAt}
                  </span>
                ) : (
                  <span className="font-semibold text-rose-600 dark:text-rose-400">
                    No Warranty (Clearance)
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
