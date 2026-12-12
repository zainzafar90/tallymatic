import { useMemo, useState } from 'react';
import { Plus, SlidersHorizontal } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency, isolateLtr } from '../../../app/format-currency';
import { Button } from '../../../components/ui/button';
import type { ComboboxOption } from '../../../components/ui/combobox';
import type { SearchProductHit } from '../../masters/masters-search.api';
import type { InvoicePreviewResponse } from '../sales-preview.api';
import { computeSalesDraftTotals, type SalesDraftLine } from './sales-line-draft.reducer';
import { SalesLineRow } from './sales-line-row';

export interface SalesLinesEditorProps {
  kind: 'quotation' | 'invoice';
  lines: SalesDraftLine[];
  selectedProducts: ReadonlyMap<string, SearchProductHit>;
  fallbackProductOptions?: ReadonlyMap<string, ComboboxOption>;
  businessUnits?: Array<{ id: string; code: string; name: string }>;
  currencyPrefix: string;
  defaultCustomerDiscountPct?: number;
  roundOffSales?: boolean;
  preview?: InvoicePreviewResponse;
  warnOnOversale?: boolean;
  canViewCost?: boolean;
  customerId?: string;
  showDiscount?: boolean;
  showTax?: boolean;
  onCreateProduct?: (idx: number, query: string) => void;
  onAddLine: () => void;
  onSelectProduct: (idx: number, productId: string, hit?: SearchProductHit) => void;
  onUpdateLine: (idx: number, patch: Partial<SalesDraftLine>) => void;
  onRemoveLine: (idx: number) => void;
}

export function SalesLinesEditor({
  kind,
  lines,
  selectedProducts,
  fallbackProductOptions,
  businessUnits = [],
  currencyPrefix,
  defaultCustomerDiscountPct = 0,
  roundOffSales = false,
  preview,
  warnOnOversale = false,
  canViewCost = false,
  customerId,
  showDiscount = true,
  showTax = true,
  onCreateProduct,
  onAddLine,
  onSelectProduct,
  onUpdateLine,
  onRemoveLine,
}: SalesLinesEditorProps) {
  const { t } = useTranslation(['sales', 'common']);
  const [showAdvancedCols, setShowAdvancedCols] = useState(false);

  const validPreviewIndexByRow = useMemo(() => {
    const map = new Map<number, number>();
    let validOrdinal = 0;

    lines.forEach((line, idx) => {
      if (line.productId && (Number(line.qty) || 0) > 0) {
        map.set(idx, validOrdinal);
        validOrdinal += 1;
      }
    });

    return map;
  }, [lines]);

  const totals = computeSalesDraftTotals(lines, selectedProducts, defaultCustomerDiscountPct);
  const canEstimate = kind === 'quotation' || !customerId;
  const estimate = roundOffSales ? Math.round(totals.estimatedTotal) : totals.estimatedTotal;
  const displayTotal = preview?.total ?? (canEstimate ? estimate : undefined);

  return (
    <div className="rounded-xl border border-zinc-950/10 bg-white dark:border-white/10 dark:bg-zinc-900/60">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-950/10 px-4 py-3 dark:border-white/10">
        <h3 className="text-sm font-semibold text-zinc-950 dark:text-white">{t('lines.title')}</h3>
        <div className="flex items-center gap-2">
          {kind === 'invoice' && (
            <Button type="button" size="xs" variant="outline" onClick={() => setShowAdvancedCols((v) => !v)}>
              <SlidersHorizontal className="size-3.5" /> {showAdvancedCols ? t('lines.hideAdvanced') : t('lines.showAdvanced')}
            </Button>
          )}
          <Button type="button" size="xs" variant="outline" onClick={onAddLine}>
            <Plus className="size-3.5" /> {t('lines.addLine')}
          </Button>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-start text-xs">
          <thead>
            <tr className="border-b border-zinc-950/10 bg-zinc-50/70 text-[11px] font-semibold uppercase text-zinc-500 dark:border-white/10 dark:bg-white/[3%] dark:text-zinc-400">
              <th className="min-w-[260px] px-3 py-2.5 text-start">{t('common:fields.product')}</th>
              {kind === 'invoice' && showAdvancedCols && <th className="min-w-[130px] px-2 py-2.5 text-start">{t('lines.columns.batchLot')}</th>}
              {kind === 'invoice' && showAdvancedCols && <th className="min-w-[120px] px-2 py-2.5 text-start">{t('lines.columns.division')}</th>}
              <th className="w-20 px-2 py-2.5 text-end">{t('lines.columns.qty')}</th>
              <th className="w-28 px-2 py-2.5 text-end">{t('common:fields.rate')}</th>
              {showDiscount && <th className="w-20 px-2 py-2.5 text-end">{t('lines.columns.discPct')}</th>}
              {showTax && <th className="w-20 px-2 py-2.5 text-end">{t('lines.columns.taxPct')}</th>}
              <th className="w-28 px-3 py-2.5 text-end">{t('lines.columns.net')}</th>
              <th className="w-16 px-2 py-2.5" />
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
            {lines.map((line, idx) => {
              const validIdx = validPreviewIndexByRow.get(idx);

              return (
                <SalesLineRow
                  key={line.key}
                  index={idx}
                  kind={kind}
                  line={line}
                  product={selectedProducts.get(line.productId)}
                  fallbackOption={fallbackProductOptions?.get(line.productId)}
                  businessUnits={businessUnits}
                  currencyPrefix={currencyPrefix}
                  previewLine={validIdx !== undefined ? preview?.lines[validIdx] : undefined}
                  fallbackTotal={canEstimate ? totals.lineTotals[idx] : undefined}
                  showAdvancedCols={showAdvancedCols}
                  warnOnOversale={warnOnOversale}
                  canViewCost={canViewCost}
                  canRemove={lines.length > 1}
                  customerId={customerId}
                  showDiscount={showDiscount}
                  showTax={showTax}
                  onCreateProduct={onCreateProduct}
                  onSelectProduct={onSelectProduct}
                  onUpdateLine={onUpdateLine}
                  onRemoveLine={onRemoveLine}
                />
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-950/10 px-4 py-3 text-xs dark:border-white/10">
        <span className="text-zinc-500 dark:text-zinc-400">{t('lines.rateHint')}</span>
        <div className="flex items-center gap-4">
          <span className="font-mono-num font-medium text-zinc-600 dark:text-zinc-300">
            {t('lines.totalQty', { qty: totals.totalQty })}
          </span>
          <span className="font-mono-num text-sm font-semibold text-zinc-950 dark:text-white">
            {t('lines.total', { amount: displayTotal === undefined ? '—' : isolateLtr(formatDisplayCurrency(displayTotal, currencyPrefix)) })}
          </span>
        </div>
      </div>
    </div>
  );
}
