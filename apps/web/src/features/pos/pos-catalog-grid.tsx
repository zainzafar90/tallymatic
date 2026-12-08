import { Plus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import type { SearchProductHit } from '../masters/masters-search.api';

export interface PosCatalogGridProps {
  catalog: SearchProductHit[];
  currencyPrefix: string;
  onAdd: (prod: SearchProductHit) => void;
}

export function PosCatalogGrid({ catalog, currencyPrefix, onAdd }: PosCatalogGridProps) {
  const { t } = useTranslation('pos');

  return (
    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
      {catalog.map((prod) => (
        <button
          key={prod.id}
          type="button"
          onClick={() => onAdd(prod)}
          className="flex cursor-pointer items-center justify-between rounded-xl border border-zinc-950/10 bg-white p-3.5 text-start hover:border-emerald-500/50 dark:border-white/10 dark:bg-zinc-900/60"
        >
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-zinc-950 dark:text-white">{prod.name}</p>
            <p className="text-xs text-zinc-500">
              <span className="font-mono-num">{prod.code}</span> · {t('page.inStock', { stock: prod.stockOnHand })}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <span className="font-mono-num text-sm font-bold text-emerald-600 dark:text-emerald-400">
              {formatDisplayCurrency(prod.salePrice, currencyPrefix)}
            </span>
            <Plus className="size-4 text-zinc-400" />
          </div>
        </button>
      ))}
    </div>
  );
}
