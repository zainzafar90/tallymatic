import { useEffect, useRef, useState } from 'react';
import { Check, Plus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import type { SearchProductHit } from '../masters/masters-search.api';

export interface PosCatalogGridProps {
  catalog: SearchProductHit[];
  cartQtyById: ReadonlyMap<string, number>;
  currencyPrefix: string;
  onAdd: (prod: SearchProductHit) => void;
}

const TAP_FLASH_MS = 280;

export function PosCatalogGrid({ catalog, cartQtyById, currencyPrefix, onAdd }: PosCatalogGridProps) {
  const { t } = useTranslation('pos');
  const [flashingIds, setFlashingIds] = useState<ReadonlySet<string>>(() => new Set());
  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  useEffect(() => {
    const timers = timersRef.current;

    return () => {
      for (const timer of timers.values()) {
        clearTimeout(timer);
      }

      timers.clear();
    };
  }, []);

  const handleCardTap = (prod: SearchProductHit) => {
    onAdd(prod);
    const existing = timersRef.current.get(prod.id);

    if (existing) {
      clearTimeout(existing);
    }

    setFlashingIds((prev) => {
      const next = new Set(prev);

      next.add(prod.id);

      return next;
    });
    const timer = setTimeout(() => {
      timersRef.current.delete(prod.id);
      setFlashingIds((prev) => {
        if (!prev.has(prod.id)) {
          return prev;
        }

        const next = new Set(prev);

        next.delete(prod.id);

        return next;
      });
    }, TAP_FLASH_MS);

    timersRef.current.set(prod.id, timer);
  };

  return (
    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
      {catalog.map((prod) => {
        const cartQty = cartQtyById.get(prod.id) ?? 0;
        const isFlashing = flashingIds.has(prod.id);

        return (
          <button
            key={prod.id}
            type="button"
            title={prod.name}
            data-pos-product-id={prod.id}
            data-pos-flashing={isFlashing ? '1' : '0'}
            onClick={() => handleCardTap(prod)}
            className={
              isFlashing
                ? 'flex min-h-[76px] cursor-pointer items-center justify-between gap-2.5 rounded-xl border border-emerald-500 bg-emerald-500/10 p-3.5 text-start ring-2 ring-emerald-500/35 transition-all duration-150 active:scale-[0.97] dark:border-emerald-400 dark:bg-emerald-500/15'
                : 'flex min-h-[76px] cursor-pointer items-center justify-between gap-2.5 rounded-xl border border-zinc-950/10 bg-white p-3.5 text-start transition-all duration-150 hover:border-emerald-500/50 active:scale-[0.97] dark:border-white/10 dark:bg-zinc-900/60'
            }
          >
            <div className="min-w-0 flex-1">
              <p className="line-clamp-2 break-words text-sm font-semibold leading-snug text-zinc-950 dark:text-white">{prod.name}</p>
              <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-zinc-500">
                <span className="font-mono-num">{prod.code}</span>
                <span>· {t('page.inStock', { stock: prod.stockOnHand })}</span>
                {cartQty > 0 && (
                  <span className="font-mono-num inline-flex items-center rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                    ×{cartQty}
                  </span>
                )}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <span className="font-mono-num text-sm font-bold text-emerald-600 dark:text-emerald-400">
                {formatDisplayCurrency(prod.salePrice, currencyPrefix)}
              </span>
              {isFlashing ? (
                <span className="inline-flex items-center gap-0.5 rounded-full bg-emerald-500 px-2 py-0.5 text-[11px] font-bold text-white shadow-sm">
                  <Check className="size-3" />
                  +1
                </span>
              ) : (
                <Plus className="size-4 text-zinc-400" />
              )}
            </div>
          </button>
        );
      })}
    </div>
  );
}
