import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { Badge } from '../../components/ui/badge';
import { DateText } from '../../components/ui/date-text';
import { TableContainer } from '../../components/ui/table-container';
import type { ManufacturingOverviewDto } from './manufacturing.api';

export interface LandedCostsTableProps {
  rows: ManufacturingOverviewDto['landedCosts'];
  currencyPrefix: string;
}

export function LandedCostsTable({ rows, currencyPrefix }: LandedCostsTableProps) {
  const { t } = useTranslation('manufacturing');

  if (rows.length === 0) {
    return null;
  }

  return (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold">Landed Cost Capitalizations (LND)</h3>
      <TableContainer>
        <table className="min-w-full divide-y divide-zinc-950/10 text-xs dark:divide-white/10">
          <thead className="bg-zinc-50 uppercase text-zinc-500 dark:bg-white/5">
            <tr>
              <th className="px-3 py-2 text-start">Voucher / Shipment</th>
              <th className="px-3 py-2 text-start">Reference</th>
              <th className="px-3 py-2 text-start">Date</th>
              <th className="px-3 py-2 text-start">Basis</th>
              <th className="px-3 py-2 text-end">Capitalized</th>
              <th className="px-3 py-2 text-end">COGS Catch-Up</th>
              <th className="px-3 py-2 text-end">Total</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
            {rows.map((row) => (
              <tr key={row.id}>
                <td className="px-3 py-2 font-mono-num font-semibold">
                  <div>{row.voucherNo}</div>
                  {row.lcNumber && <div className="font-normal">{t('landed.lcNumber')} · {row.lcNumber}</div>}
                  {row.shipmentRef && <div className="text-[10px] font-normal text-zinc-400">{row.shipmentRef}</div>}
                </td>
                <td className="px-3 py-2">{row.reference}</td>
                <td className="px-3 py-2 font-mono-num text-zinc-500"><DateText value={row.date} /></td>
                <td className="px-3 py-2">
                  <Badge color="zinc">{row.allocationMethod}</Badge>
                  <div className="mt-1 text-zinc-500 dark:text-zinc-400">{t('landed.layers', { count: row.layerCount })}</div>
                </td>
                <td className="px-3 py-2 text-end font-mono-num">{formatDisplayCurrency(row.capitalized, currencyPrefix)}</td>
                <td className="px-3 py-2 text-end font-mono-num text-zinc-500">{formatDisplayCurrency(row.cogsCatchup, currencyPrefix)}</td>
                <td className="px-3 py-2 text-end font-mono-num font-semibold">{formatDisplayCurrency(row.totalCharges, currencyPrefix)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableContainer>
    </div>
  );
}
