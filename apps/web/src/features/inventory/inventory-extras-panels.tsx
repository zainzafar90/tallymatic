import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { Badge } from '../../components/ui/badge';
import { DateText } from '../../components/ui/date-text';
import { TableContainer } from '../../components/ui/table-container';
import type { StockAdjustmentRowDto, WarehousesOverviewDto } from './warehouses.api';

export interface InventoryExtrasPanelsProps {
  adjustments: StockAdjustmentRowDto[];
  productUoms: WarehousesOverviewDto['productUoms'];
  currencyPrefix: string;
}

export function InventoryExtrasPanels({ adjustments, productUoms, currencyPrefix }: InventoryExtrasPanelsProps) {
  const { t } = useTranslation(['inventory', 'common']);

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
      <div className="space-y-2">
        <h3 className="text-sm font-semibold text-zinc-950 dark:text-white">
          {t('adjustments.history', { count: adjustments.length })}
        </h3>
        <TableContainer>
          <table className="min-w-full divide-y divide-zinc-950/10 text-xs dark:divide-white/10">
            <thead className="bg-zinc-50 uppercase text-zinc-500 dark:bg-white/5 dark:text-zinc-400">
              <tr>
                <th className="px-3 py-2 text-start">{t('adjustments.columns.ref')}</th>
                <th className="px-3 py-2 text-start">{t('adjustments.columns.date')}</th>
                <th className="px-3 py-2 text-start">{t('adjustments.columns.itemType')}</th>
                <th className="px-3 py-2 text-end">{t('adjustments.columns.value')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
              {adjustments.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-3 py-5 text-center text-zinc-500">
                    {t('adjustments.empty')}
                  </td>
                </tr>
              ) : (
                adjustments.slice(0, 15).map((adj) => (
                  <tr key={adj.id}>
                    <td className="px-3 py-2 font-mono-num font-semibold" dir="ltr">{adj.voucherNo}</td>
                    <td className="px-3 py-2 font-mono-num text-zinc-500"><DateText value={adj.date} /></td>
                    <td className="px-3 py-2">
                      <Badge color={adj.direction === 'in' ? 'emerald' : 'amber'} className="me-1.5 text-[10px]">
                        {adj.direction === 'in' ? t('adjustments.stockIn') : t('adjustments.stockOut')}
                      </Badge>
                      <span className="text-zinc-800 dark:text-zinc-200">{adj.productName}</span>
                    </td>
                    <td className="px-3 py-2 text-end font-mono-num font-semibold">
                      {adj.value === null ? t('adjustments.hidden') : formatDisplayCurrency(adj.value, currencyPrefix)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </TableContainer>
      </div>

      <div className="space-y-2">
        <h3 className="text-sm font-semibold text-zinc-950 dark:text-white">
          {t('adjustments.packSizes', { count: productUoms.length })}
        </h3>
        <TableContainer>
          <table className="min-w-full divide-y divide-zinc-950/10 text-xs dark:divide-white/10">
            <thead className="bg-zinc-50 uppercase text-zinc-500 dark:bg-white/5 dark:text-zinc-400">
              <tr>
                <th className="px-3 py-2 text-start">{t('adjustments.packColumns.product')}</th>
                <th className="px-3 py-2 text-start">{t('adjustments.packColumns.packUnit')}</th>
                <th className="px-3 py-2 text-end">{t('adjustments.packColumns.unitsPerPack')}</th>
                <th className="px-3 py-2 text-end">{t('adjustments.packColumns.packPrice')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
              {productUoms.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-3 py-5 text-center text-zinc-500">
                    {t('adjustments.packEmpty')}
                  </td>
                </tr>
              ) : (
                productUoms.map((pu) => (
                  <tr key={pu.id}>
                    <td className="px-3 py-2 font-medium text-zinc-900 dark:text-white">{pu.productName}</td>
                    <td className="px-3 py-2"><Badge color="zinc">{pu.uomCode}</Badge></td>
                    <td className="px-3 py-2 text-end font-mono-num">{pu.conversionFactor}</td>
                    <td className="px-3 py-2 text-end font-mono-num">
                      {pu.salePrice !== null ? formatDisplayCurrency(pu.salePrice, currencyPrefix) : t('adjustments.packAuto')}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </TableContainer>
      </div>
    </div>
  );
}
