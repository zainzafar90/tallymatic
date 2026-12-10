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

export function PosCartLines({ cart, currencyPrefix, onChangeQty, onRemoveItem }: PosCartLinesProps) {
  const { t } = useTranslation('pos');

  return (
    <>
      {cart.map((item) => (
        <div key={item.productId} className="flex items-center justify-between gap-2 border-t border-zinc-950/5 pt-2 text-xs dark:border-white/5">
          <span className="min-w-0 flex-1 truncate font-medium">{item.name}</span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              aria-label={t('cart.decrease', { name: item.name })}
              onClick={() => onChangeQty(item.productId, -1)}
              className="flex size-6 cursor-pointer items-center justify-center rounded border border-zinc-950/10 hover:bg-zinc-100 dark:border-white/10 dark:hover:bg-white/10"
            >
              <Minus className="size-3" />
            </button>
            <span className="font-mono-num w-6 text-center font-semibold">{item.qty}</span>
            <button
              type="button"
              aria-label={t('cart.increase', { name: item.name })}
              onClick={() => onChangeQty(item.productId, 1)}
              className="flex size-6 cursor-pointer items-center justify-center rounded border border-zinc-950/10 hover:bg-zinc-100 dark:border-white/10 dark:hover:bg-white/10"
            >
              <Plus className="size-3" />
            </button>
            <span className="font-mono-num ms-1 w-20 text-end" dir="ltr">{formatDisplayCurrency(item.unitPrice * item.qty, currencyPrefix)}</span>
            <button
              type="button"
              aria-label={t('cart.removeItem')}
              onClick={() => onRemoveItem(item.productId)}
              className="cursor-pointer text-zinc-400 hover:text-rose-500"
            >
              <Trash2 className="size-3.5" />
            </button>
          </div>
        </div>
      ))}
    </>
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
        {!isOfflineQueue && (
          <>
            <span className="h-4 w-px shrink-0 bg-white/30" aria-hidden="true" />
            <span className="font-mono-num shrink-0 text-base font-extrabold tracking-tight" dir="ltr">
              {formatDisplayCurrency(cartTotal, currencyPrefix)}
            </span>
          </>
        )}
      </Button>
    </div>
  );
}
