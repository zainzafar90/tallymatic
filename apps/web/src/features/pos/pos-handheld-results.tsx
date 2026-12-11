import { Plus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import type { SearchProductHit } from '../masters/masters-search.api';

export interface PosHandheldResultsProps {
  items: SearchProductHit[];
  query: string;
  isSearching: boolean;
  cartQtyById: ReadonlyMap<string, number>;
  currencyPrefix: string;
  onPick: (prod: SearchProductHit) => void;
}

export function PosHandheldResults({ items, query, isSearching, cartQtyById, currencyPrefix, onPick }: PosHandheldResultsProps) {
  const { t } = useTranslation(['pos', 'common', 'ui']);

  if (items.length === 0) {
    return (
      <p data-pos-handheld-empty="true" className="px-1 py-8 text-center text-sm text-zinc-500 dark:text-zinc-400">
        {isSearching ? t('common:states.searching') : t('ui:combobox.noMatches', { query })}
      </p>
    );
  }

  return (
    <ul data-pos-handheld-results="true" className="divide-y divide-zinc-950/5 overflow-hidden rounded-xl border border-zinc-950/10 bg-white dark:divide-white/5 dark:border-white/10 dark:bg-zinc-900/60">
      {items.map((prod) => {
        const inCart = cartQtyById.get(prod.id) ?? 0;

        return (
          <li key={prod.id}>
            <button
              type="button"
              data-pos-handheld-item={prod.id}
              onClick={() => onPick(prod)}
              className="flex min-h-14 w-full cursor-pointer items-center gap-3 px-3.5 py-2.5 text-start active:bg-emerald-500/10"
            >
              <span className="min-w-0 flex-1">
                <span className="line-clamp-2 break-words text-sm font-semibold text-zinc-950 dark:text-white">{prod.name}</span>
                <span className="mt-0.5 block truncate text-xs text-zinc-500 dark:text-zinc-400">
                  <span className="font-mono-num">{prod.code}</span>
                  <span> · {t('pos:page.inStock', { stock: prod.stockOnHand })}</span>
                  {inCart > 0 && <span className="font-semibold text-emerald-700 dark:text-emerald-400"> · ×{inCart}</span>}
                </span>
              </span>
              <span className="font-mono-num shrink-0 whitespace-nowrap text-sm font-bold text-emerald-600 dark:text-emerald-400" dir="ltr">
                {formatDisplayCurrency(prod.salePrice, currencyPrefix)}
              </span>
              <span aria-hidden="true" className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-white">
                <Plus className="size-4" />
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
