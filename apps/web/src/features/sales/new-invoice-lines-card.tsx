import { useMemo, useState } from 'react';
import { AlertTriangle, Plus, SlidersHorizontal, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatCurrency, formatDisplayCurrency, isolateLtr } from '../../app/format-currency';
import { AsyncEntityCombobox } from '../../components/ui/async-entity-combobox';
import { Button } from '../../components/ui/button';
import type { ComboboxOption } from '../../components/ui/combobox';
import { Select } from '../../components/ui/select';
import type { SearchProductHit } from '../masters/masters-search.api';
import type { InvoicePreviewResponse } from './sales-preview.api';

export interface InvoiceDraftLine {
  key: string;
  productId: string;
  lotId: string;
  businessUnitId: string;
  qty: string;
  unitPrice: string;
  discountPct: string;
  taxRatePct: string;
}

export interface NewInvoiceLinesCardProps {
  lines: InvoiceDraftLine[];
  selectedProducts: ReadonlyMap<string, SearchProductHit>;
  fallbackProductOptions?: ReadonlyMap<string, ComboboxOption>;
  businessUnits: Array<{ id: string; code: string; name: string }>;
  currencyPrefix: string;
  estimatedTotal: number;
  preview?: InvoicePreviewResponse;
  warnOnOversale: boolean;
  onAddLine: () => void;
  onSelectProduct: (idx: number, productId: string, hit?: SearchProductHit) => void;
  onUpdateLine: (idx: number, patch: Partial<InvoiceDraftLine>) => void;
  onRemoveLine: (idx: number) => void;
}

const mapProductOption = (p: SearchProductHit, stockLabel: string): ComboboxOption => ({
  value: p.id,
  label: `${p.code} · ${p.name}`,
  description: stockLabel,
  keywords: `${p.code} ${p.name}`,
});

export function NewInvoiceLinesCard({
  lines, selectedProducts, fallbackProductOptions, businessUnits,
  currencyPrefix, estimatedTotal, preview, warnOnOversale,
  onAddLine, onSelectProduct, onUpdateLine, onRemoveLine,
}: NewInvoiceLinesCardProps) {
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

  return (
    <div className="rounded-xl border border-zinc-950/10 bg-white dark:border-white/10 dark:bg-zinc-900/60">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-950/10 px-4 py-3 dark:border-white/10">
        <h3 className="text-sm font-semibold text-zinc-950 dark:text-white">{t('lines.title')}</h3>
        <div className="flex items-center gap-2">
          <Button type="button" size="xs" variant="outline" onClick={() => setShowAdvancedCols((v) => !v)}>
            <SlidersHorizontal className="size-3.5" /> {showAdvancedCols ? t('lines.hideAdvanced') : t('lines.showAdvanced')}
          </Button>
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
              {showAdvancedCols && <th className="min-w-[130px] px-2 py-2.5 text-start">{t('lines.columns.batchLot')}</th>}
              {showAdvancedCols && <th className="min-w-[120px] px-2 py-2.5 text-start">{t('lines.columns.division')}</th>}
              <th className="w-20 px-2 py-2.5 text-end">{t('lines.columns.qty')}</th>
              <th className="w-28 px-2 py-2.5 text-end">{t('common:fields.rate')}</th>
              <th className="w-20 px-2 py-2.5 text-end">{t('lines.columns.discPct')}</th>
              <th className="w-20 px-2 py-2.5 text-end">{t('lines.columns.taxPct')}</th>
              <th className="w-28 px-3 py-2.5 text-end">{t('lines.columns.net')}</th>
              <th className="w-10 px-2 py-2.5" />
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
            {lines.map((line, idx) => {
              const prod = selectedProducts.get(line.productId);
              const lots = prod?.lots ?? [];
              const qtyNum = Number(line.qty) || 0;
              const isOversold = warnOnOversale && prod !== undefined && qtyNum > prod.stockOnHand;
              const validIdx = validPreviewIndexByRow.get(idx);
              const prevLine = validIdx !== undefined ? preview?.lines[validIdx] : undefined;
              const rate = line.unitPrice.trim() ? Number(line.unitPrice) : (prevLine?.unitPrice ?? prod?.salePrice ?? 0);
              const gross = qtyNum * rate;
              const net = gross * (1 - (Number(line.discountPct) || 0) / 100);
              const lineTotal = prevLine ? prevLine.lineTotal : Math.max(0, net + net * ((Number(line.taxRatePct) || 0) / 100));
              const cellInput = 'font-mono-num h-8 w-full rounded-md border border-zinc-950/10 bg-white px-2 text-end text-xs outline-none focus:border-emerald-500 dark:border-white/10 dark:bg-zinc-950';
              const blockEnter = (e: React.KeyboardEvent<HTMLInputElement>) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                }
              };

              return (
                <tr key={line.key} className="hover:bg-zinc-950/[1.5%] dark:hover:bg-white/[1.5%]">
                  <td className="px-3 py-2">
                    <AsyncEntityCombobox<SearchProductHit>
                      ariaLabel={t('lines.productAria', { n: idx + 1 })}
                      entityType="products"
                      value={line.productId}
                      fallbackOption={fallbackProductOptions?.get(line.productId)}
                      placeholder={t('lines.productPlaceholder')}
                      compact
                      mapOption={(p) => mapProductOption(p, t('lines.stockQty', { qty: p.stockOnHand }))}
                      onSelect={(productId, hit) => onSelectProduct(idx, productId, hit)}
                    />
                    {prevLine?.priceSource === 'price_list' && !line.unitPrice.trim() && (
                      <p className="mt-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                        {t('lines.priceListApplied', { price: isolateLtr(formatDisplayCurrency(prevLine.unitPrice, currencyPrefix)) })}
                      </p>
                    )}
                    {isOversold && prod && (
                      <p className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-amber-700 dark:text-amber-400">
                        <AlertTriangle className="size-3 shrink-0" />
                        <span>{t('lines.oversold', { stock: prod.stockOnHand })}</span>
                      </p>
                    )}
                  </td>
                  {showAdvancedCols && (
                    <td className="px-2 py-2">
                      <Select
                        compact
                        ariaLabel={t('lines.lotAria', { n: idx + 1 })}
                        value={line.lotId}
                        options={[
                          { value: '', label: t('lines.autoFifo') },
                          ...lots.map((l) => ({ value: l.id, label: l.lotCode, description: t('lines.stockQty', { qty: l.qtyRemaining }) })),
                        ]}
                        onChange={(lotId) => onUpdateLine(idx, { lotId })}
                      />
                    </td>
                  )}
                  {showAdvancedCols && (
                    <td className="px-2 py-2">
                      <Select
                        compact
                        ariaLabel={t('lines.divisionAria', { n: idx + 1 })}
                        value={line.businessUnitId}
                        options={[
                          { value: '', label: t('lines.defaultDivision') },
                          ...businessUnits.map((u) => ({ value: u.id, label: u.name })),
                        ]}
                        onChange={(businessUnitId) => onUpdateLine(idx, { businessUnitId })}
                      />
                    </td>
                  )}
                  <td className="px-2 py-2">
                    <input type="number" min={0.01} step="any" value={line.qty} onKeyDown={blockEnter} onChange={(e) => onUpdateLine(idx, { qty: e.target.value })} className={cellInput} />
                  </td>
                  <td className="px-2 py-2">
                    <input type="text" placeholder={prevLine ? String(prevLine.unitPrice) : t('lines.auto')} value={line.unitPrice} onKeyDown={blockEnter} onChange={(e) => onUpdateLine(idx, { unitPrice: e.target.value })} className={cellInput} />
                  </td>
                  <td className="px-2 py-2">
                    <input type="number" min={0} max={100} step="any" placeholder="0" value={line.discountPct} onKeyDown={blockEnter} onChange={(e) => onUpdateLine(idx, { discountPct: e.target.value })} className={cellInput} />
                  </td>
                  <td className="px-2 py-2">
                    <input type="number" min={0} max={100} step="any" value={line.taxRatePct} onKeyDown={blockEnter} onChange={(e) => onUpdateLine(idx, { taxRatePct: e.target.value })} className={cellInput} />
                  </td>
                  <td className="font-mono-num px-3 py-2 text-end font-semibold text-zinc-950 dark:text-white">
                    <bdi dir="ltr">{formatCurrency(lineTotal, '')}</bdi>
                  </td>
                  <td className="px-2 py-2 text-end">
                    <button
                      type="button"
                      disabled={lines.length === 1}
                      onClick={() => onRemoveLine(idx)}
                      aria-label={t('lines.removeLine')}
                      className="cursor-pointer rounded p-1 text-zinc-400 hover:bg-zinc-100 hover:text-rose-600 disabled:opacity-30 dark:hover:bg-white/10"
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-zinc-950/10 px-4 py-3 dark:border-white/10">
        <span className="text-xs text-zinc-500">{t('lines.rateHint')}</span>
        <span className="font-mono-num text-sm font-bold text-zinc-950 dark:text-white">
          {t('lines.total', { amount: isolateLtr(formatDisplayCurrency(estimatedTotal, currencyPrefix)) })}
        </span>
      </div>
    </div>
  );
}
