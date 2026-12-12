import { Download, Save, Search, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { useUrlParam } from '../../app/url-state';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { PaginationBar } from '../../components/ui/pagination-bar';
import { QueryErrorState } from '../../components/ui/query-error-state';
import type { PriceListDto } from './price-lists.api';
import { usePriceListProducts } from './price-lists.queries';
import { usePriceListPage, usePriceListPageBounds } from './use-price-list-page';

export interface PriceListRatesCardProps {
  active: PriceListDto;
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
  draftRates,
  currencyPrefix,
  isSaving,
  isRemoving = false,
  onChangeDraft,
  onSave,
  onRemoveRate,
}: PriceListRatesCardProps) {
  const { t } = useTranslation('inventory');
  const paging = usePriceListPage('rate', PAGE_SIZE);
  const [filter, setFilter] = useUrlParam('customOnly', '0');
  const customOnly = filter === '1';
  const query = usePriceListProducts(active.id, paging.filter, customOnly);

  usePriceListPageBounds(paging, query);

  const locked = isSaving || isRemoving || paging.isSearchPending || query.isPlaceholderData;

  function toggleCustomOnly() {
    setFilter(customOnly ? '0' : '1');
    paging.pagination.onPageChange(0);
  }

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
          <Button size="xs" variant="dark" onClick={onSave} disabled={locked}>
            <Save className="size-3.5" /> {t('priceLists.rates.save')}
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-zinc-400" />
          <Input value={paging.search} maxLength={120} onChange={(e) => paging.onSearch(e.target.value)} placeholder={t('priceLists.rates.searchPlaceholder')} hasLeadingIcon />
        </div>
        <Button size="xs" variant={customOnly ? 'dark' : 'outline'} aria-pressed={customOnly} onClick={toggleCustomOnly}>
          {t('priceLists.rates.customOnly')}
        </Button>
      </div>

      {query.isError && <QueryErrorState title={t('priceLists.loadFailed')} error={query.error} onRetry={() => void query.refetch()} />}
      <div className="overflow-x-auto" aria-busy={paging.isSearchPending || query.isFetching}>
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
            {query.data?.products.map((prod) => {
              const draft = draftRates[prod.id];
              const priceVal = draft?.price ?? prod.customPrice ?? '';
              const overrideVal = draft?.override ?? prod.overrideDiscounts ?? true;

              return (
                <tr key={prod.id}>
                  <td className="py-2 pe-2 font-medium text-zinc-900 dark:text-zinc-100">
                    {prod.code} · {prod.name}
                  </td>
                  <td className="font-mono-num py-2 px-2 text-end text-zinc-500">
                    {formatDisplayCurrency(Number(prod.salePrice), currencyPrefix)}
                  </td>
                  <td className="py-2 px-2 text-end">
                    <input
                      type="number"
                      aria-label={t('priceLists.rates.columns.customRate') + ' ' + prod.code}
                      min={0.01}
                      disabled={locked}
                      step="0.01"
                      value={priceVal}
                      placeholder={t('priceLists.rates.standardPlaceholder')}
                      onChange={(e) => onChangeDraft(prod.id, { price: e.target.value, override: overrideVal })}
                      className="font-mono-num w-28 rounded-md border border-zinc-950/15 bg-white px-2 py-1 text-end text-xs dark:border-white/15 dark:bg-zinc-950"
                    />
                  </td>
                  <td className="py-2 text-center">
                    <input
                      type="checkbox"
                      aria-label={t('priceLists.rates.columns.overrideDiscounts') + ' ' + prod.code}
                      disabled={locked || !priceVal}
                      checked={!!priceVal && overrideVal}
                      onChange={(e) =>
                        onChangeDraft(prod.id, { price: priceVal, override: e.target.checked })
                      }
                      className="size-4 cursor-pointer accent-emerald-600"
                    />
                  </td>
                  <td className="py-2 ps-2 text-end">
                    {prod.customPrice !== null && (
                      <button
                        type="button"
                        disabled={locked}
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

      {query.isPending && <p className="text-xs text-zinc-500">{t('priceLists.loading')}</p>}
      {query.data?.total === 0 && <p className="text-xs text-zinc-500">{t('priceLists.noMatches')}</p>}
      <PaginationBar {...paging.pagination} total={query.data?.total ?? 0} />
    </div>
  );
}
