import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { Badge } from '../../components/ui/badge';
import { TableContainer } from '../../components/ui/table-container';
import { StockAdjustmentsTable } from './stock-adjustments-table';
import type { WarehousesOverviewDto } from './warehouses.api';

export interface InventoryExtrasPanelsProps {
  productUoms: WarehousesOverviewDto['productUoms'];
  currencyPrefix: string;
}

export function InventoryExtrasPanels({ productUoms, currencyPrefix }: InventoryExtrasPanelsProps) {
  const { t } = useTranslation(['inventory', 'common']);

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
      <StockAdjustmentsTable currencyPrefix={currencyPrefix} />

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
