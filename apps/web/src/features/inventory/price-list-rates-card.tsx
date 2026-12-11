import { useEffect, useMemo, useState } from 'react';
import { Download, Save, Search, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { PaginationBar } from '../../components/ui/pagination-bar';
import type { PriceListDto, PriceListsOverviewResponse } from './price-lists.api';

export interface PriceListRatesCardProps {
  active: PriceListDto;
  products: PriceListsOverviewResponse['products'];
  draftRates: Record<string, { price: string; override: boolean }>;
  currencyPrefix: string;
  isSaving: boolean;
  isRemoving?: boolean;
  onChangeDraft: (productId: string, next: { price: string; override: boolean }) => void;
  onSave: () => void;
  onRemoveRate: (productId: string) => void;
}

const PAGE_SIZE = 50;

export function PriceListRatesCard({
  active,
  products,
  draftRates,
  currencyPrefix,
  isSaving,
  isRemoving = false,
  onChangeDraft,
  onSave,
  onRemoveRate,
}: PriceListRatesCardProps) {
  const { t } = useTranslation('inventory');
  const [search, setSearch] = useState('');
  const [customOnly, setCustomOnly] = useState(false);
  const [page, setPage] = useState(0);

  const existingByProd = useMemo(() => new Map(active.items.map((i) => [i.productId, i])), [active.items]);
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();

    return products.filter((prod) => {
      if (customOnly && !existingByProd.has(prod.id) && !draftRates[prod.id]?.price) {
        return false;
      }

      if (!q) {
        return true;
      }

      return prod.name.toLowerCase().includes(q) || prod.code.toLowerCase().includes(q);
    });
  }, [products, search, customOnly, existingByProd, draftRates]);

  useEffect(() => {
    setPage(0);
  }, [active.id, search, customOnly]);

  const paged = filtered.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

  return (
    <div className="space-y-3 rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900/60">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-zinc-950 dark:text-white">{t('priceLists.rates.heading', { name: active.name })}</h3>
          <p className="text-xs text-zinc-500">{t('priceLists.rates.hint')}</p>
        </div>
        <div className="flex items-center gap-2">
          <a
            href={`/api/inventory/price-lists/${encodeURIComponent(active.id)}/export.csv`}
            className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-zinc-950/10 bg-white px-2.5 text-xs font-semibold text-zinc-800 hover:bg-zinc-50 dark:border-white/10 dark:bg-white/5 dark:text-zinc-200"
          >
            <Download className="size-3.5" /> {t('priceLists.rates.exportCsv')}
          </a>
          <Button size="xs" variant="dark" onClick={onSave} disabled={isSaving}>
            <Save className="size-3.5" /> {t('priceLists.rates.save')}
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-zinc-400" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('priceLists.rates.searchPlaceholder')} hasLeadingIcon />
        </div>
        <Button size="xs" variant={customOnly ? 'dark' : 'outline'} onClick={() => setCustomOnly((v) => !v)}>
          {t('priceLists.rates.customOnly')}
        </Button>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-start text-xs">
          <thead>
            <tr className="border-b border-zinc-950/10 text-[11px] text-zinc-500 dark:border-white/10">
              <th className="py-2">{t('priceLists.rates.columns.product')}</th>
              <th className="py-2 text-end">{t('priceLists.rates.columns.standardPrice')}</th>
              <th className="py-2 text-end">{t('priceLists.rates.columns.customRate')}</th>
              <th className="py-2 text-center">{t('priceLists.rates.columns.overrideDiscounts')}</th>
              <th className="py-2 text-end" />
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
            {paged.map((prod) => {
              const saved = existingByProd.get(prod.id);
              const draft = draftRates[prod.id];
              const savedPrice = saved ? String(saved.customPrice) : '';
              const priceVal = draft ? draft.price : savedPrice;
              const overrideVal = draft ? draft.override : (saved?.overrideDiscounts ?? true);

              return (
                <tr key={prod.id}>
                  <td className="py-2 pe-2 font-medium text-zinc-900 dark:text-zinc-100">
                    {prod.code} · {prod.name}
                  </td>
                  <td className="font-mono-num py-2 px-2 text-end text-zinc-500">
                    {formatDisplayCurrency(prod.salePrice, currencyPrefix)}
                  </td>
                  <td className="py-2 px-2 text-end">
                    <input
                      type="number"
                      min={0.01}
                      step="any"
                      value={priceVal}
                      placeholder={t('priceLists.rates.standardPlaceholder')}
                      onChange={(e) => onChangeDraft(prod.id, { price: e.target.value, override: overrideVal })}
                      className="font-mono-num w-28 rounded-md border border-zinc-950/15 bg-white px-2 py-1 text-end text-xs dark:border-white/15 dark:bg-zinc-950"
                    />
                  </td>
                  <td className="py-2 text-center">
                    <input
                      type="checkbox"
                      checked={overrideVal}
                      onChange={(e) =>
                        onChangeDraft(prod.id, { price: priceVal || String(prod.salePrice), override: e.target.checked })
                      }
                      className="size-4 cursor-pointer accent-emerald-600"
                    />
                  </td>
                  <td className="py-2 ps-2 text-end">
                    {saved && (
                      <button
                        type="button"
                        disabled={isRemoving}
                        aria-label={t('priceLists.rates.removeRate', { product: prod.name })}
                        onClick={() => onRemoveRate(prod.id)}
                        className="inline-flex cursor-pointer items-center justify-center rounded p-1 text-zinc-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-50 dark:hover:bg-red-500/15 dark:hover:text-red-400"
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <PaginationBar page={page} pageSize={PAGE_SIZE} total={filtered.length} onPageChange={setPage} />
    </div>
  );
}
