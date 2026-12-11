import { useRef } from 'react';
import { CheckCircle2, Loader2, Minus, Plus, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { Button } from '../../components/ui/button';
import type { PosCartLine } from './pos-cart-panel';

export interface PosCartLinesProps {
  cart: PosCartLine[];
  currencyPrefix: string;
  onChangeQty: (productId: string, delta: number) => void;
  onRemoveItem: (productId: string) => void;
  onEmptied: () => void;
  stacked?: boolean;
}

const LINE_CLS = {
  row: 'flex items-center gap-2 py-2 first:pt-0 text-xs',
  name: 'min-w-0 flex-1 truncate font-medium text-zinc-900 dark:text-zinc-100',
  amount: 'min-w-[6.25rem] text-end',
  touch: 'size-6',
};

/* Phones need two rows and 36px touch targets */
const STACKED_LINE_CLS = {
  row: 'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 py-3 first:pt-0 text-sm',
  name: 'col-start-1 row-start-1 line-clamp-2 break-words font-medium text-zinc-900 dark:text-zinc-100',
  amount: 'col-start-2 row-start-1 text-end',
  touch: 'size-9',
};

const STEP_BTN_CLS = 'flex shrink-0 cursor-pointer items-center justify-center text-zinc-600 transition-colors hover:bg-zinc-200/70 hover:text-zinc-950 dark:text-zinc-300 dark:hover:bg-white/10 dark:hover:text-white';

type LineControl = 'decrease' | 'remove';

export function PosCartLines({ cart, currencyPrefix, onChangeQty, onRemoveItem, onEmptied, stacked = false }: PosCartLinesProps) {
  const { t } = useTranslation('pos');
  const cls = stacked ? STACKED_LINE_CLS : LINE_CLS;
  const listRef = useRef<HTMLDivElement | null>(null);

  function dropLine(index: number, control: LineControl, drop: () => void) {
    const rows = listRef.current?.children;
    const sibling = rows?.[index + 1] ?? rows?.[index - 1];
    const next = sibling?.querySelector<HTMLButtonElement>(`[data-pos-line-control="${control}"]`);

    drop();

    if (next) {
      next.focus();
    } else {
      onEmptied();
    }
  }

  function handleDecrease(index: number, item: PosCartLine) {
    if (item.qty > 1) {
      onChangeQty(item.productId, -1);

      return;
    }

    dropLine(index, 'decrease', () => onChangeQty(item.productId, -1));
  }

  return (
    <div ref={listRef} className="divide-y divide-zinc-950/5 dark:divide-white/5">
      {cart.map((item, index) => (
        <div key={item.productId} className={cls.row}>
          <span className={cls.name}>{item.name}</span>

          <div className="inline-flex shrink-0 items-center justify-self-start overflow-hidden rounded-md border border-zinc-950/10 bg-zinc-50/70 dark:border-white/10 dark:bg-white/5">
            <button
              type="button"
              aria-label={t('cart.decrease', { name: item.name })}
              data-pos-line-control="decrease"
              onClick={() => handleDecrease(index, item)}
              className={`${STEP_BTN_CLS} ${cls.touch}`}
            >
              <Minus className="size-3" />
            </button>
            <span className="font-mono-num min-w-6 border-x border-zinc-950/10 px-1 text-center font-semibold text-zinc-950 dark:border-white/10 dark:text-white">
              {item.qty}
            </span>
            <button
              type="button"
              aria-label={t('cart.increase', { name: item.name })}
              onClick={() => onChangeQty(item.productId, 1)}
              className={`${STEP_BTN_CLS} ${cls.touch}`}
            >
              <Plus className="size-3" />
            </button>
          </div>

          <span
            className={`font-mono-num shrink-0 whitespace-nowrap font-semibold text-zinc-900 dark:text-zinc-100 ${cls.amount}`}
            dir="ltr"
          >
            {formatDisplayCurrency(item.unitPrice * item.qty, currencyPrefix)}
          </span>

          <button
            type="button"
            aria-label={t('cart.removeItem')}
            data-pos-line-control="remove"
            onClick={() => dropLine(index, 'remove', () => onRemoveItem(item.productId))}
            className={`flex shrink-0 cursor-pointer items-center justify-center justify-self-end rounded text-zinc-400 transition-colors hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-500/10 dark:hover:text-rose-400 ${cls.touch}`}
          >
            <Trash2 className="size-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}

export interface PosCheckoutFooterProps {
  submitLabel: string;
  cartTotal: number;
  changeDue: number;
  currencyPrefix: string;
  isOfflineQueue: boolean;
  isBusy: boolean;
  disabled: boolean;
  onCheckout: () => void;
}

export function PosCheckoutFooter({
  submitLabel,
  cartTotal,
  changeDue,
  currencyPrefix,
  isOfflineQueue,
  isBusy,
  disabled,
  onCheckout,
}: PosCheckoutFooterProps) {
  const { t } = useTranslation('pos');

  return (
    <div className="space-y-2.5 pt-1">
      {changeDue > 0 && (
        <div
          data-pos-change-due="true"
          className="flex items-center justify-between rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-3 py-2 text-xs font-semibold text-emerald-800 dark:border-emerald-400/30 dark:text-emerald-300"
        >
          <span>{t('cart.changeDue')}</span>
          <span className="font-mono-num text-sm font-bold" dir="ltr">
            {formatDisplayCurrency(changeDue, currencyPrefix)}
          </span>
        </div>
      )}

      <Button
        variant="primary"
        disabled={disabled}
        onClick={onCheckout}
        data-pos-checkout-btn="true"
        className="h-14 w-full gap-x-2.5 rounded-xl px-5 text-base font-bold shadow-md shadow-emerald-600/20 sm:h-14 sm:px-5 sm:text-base @max-[22.5rem]:gap-x-2 @max-[22.5rem]:px-3 @max-[22.5rem]:text-sm"
      >
        {isBusy ? <Loader2 className="size-5 shrink-0 animate-spin" /> : <CheckCircle2 className="size-5 shrink-0" />}
        <span className="truncate">{isOfflineQueue ? t('cart.queueOffline') : submitLabel}</span>
        <span className="h-4 w-px shrink-0 bg-white/30" aria-hidden="true" />
        <span className="font-mono-num shrink-0 text-base font-extrabold tracking-tight" dir="ltr">
          {formatDisplayCurrency(cartTotal, currencyPrefix)}
        </span>
      </Button>
    </div>
  );
}
