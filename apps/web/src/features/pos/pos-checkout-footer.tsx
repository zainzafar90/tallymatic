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
}

const STEP_BTN_CLS = 'flex size-6 shrink-0 cursor-pointer items-center justify-center text-zinc-600 transition-colors hover:bg-zinc-200/70 hover:text-zinc-950 dark:text-zinc-300 dark:hover:bg-white/10 dark:hover:text-white';

export function PosCartLines({ cart, currencyPrefix, onChangeQty, onRemoveItem }: PosCartLinesProps) {
  const { t } = useTranslation('pos');

  return (
    <div className="divide-y divide-zinc-950/5 dark:divide-white/5">
      {cart.map((item) => (
        <div key={item.productId} className="flex items-center gap-2 py-2 first:pt-0 text-xs">
          <span className="min-w-0 flex-1 truncate font-medium text-zinc-900 dark:text-zinc-100">{item.name}</span>

          <div className="inline-flex shrink-0 items-center overflow-hidden rounded-md border border-zinc-950/10 bg-zinc-50/70 dark:border-white/10 dark:bg-white/5">
            <button
              type="button"
              aria-label={t('cart.decrease', { name: item.name })}
              onClick={() => onChangeQty(item.productId, -1)}
              className={STEP_BTN_CLS}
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
              className={STEP_BTN_CLS}
            >
              <Plus className="size-3" />
            </button>
          </div>

          <span
            className="font-mono-num min-w-[6.25rem] shrink-0 whitespace-nowrap text-end font-semibold text-zinc-900 dark:text-zinc-100"
            dir="ltr"
          >
            {formatDisplayCurrency(item.unitPrice * item.qty, currencyPrefix)}
          </span>

          <button
            type="button"
            aria-label={t('cart.removeItem')}
            onClick={() => onRemoveItem(item.productId)}
            className="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded text-zinc-400 transition-colors hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-500/10 dark:hover:text-rose-400"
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
        className="h-14 w-full gap-x-2.5 rounded-xl px-5 text-base font-bold shadow-md shadow-emerald-600/20 sm:h-14 sm:px-5 sm:text-base"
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
