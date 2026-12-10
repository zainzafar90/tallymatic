import type { RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { Input } from '../../components/ui/input';

export interface PosCartDiscountProps {
  currencyPrefix: string;
  discountType: 'amount' | 'pct';
  discountValue: string;
  cartSubtotal: number;
  cartDiscount: number;
  inputRef?: RefObject<HTMLInputElement | null>;
  onSubmitShortcut?: () => void;
  onTypeChange: (val: 'amount' | 'pct') => void;
  onValueChange: (val: string) => void;
}

const FLAT_INPUT_RE = /^\d*(\.\d{0,2})?$/;

function acceptDiscountInput(type: 'amount' | 'pct', value: string, apply: (val: string) => void): void {
  if (type === 'pct' || FLAT_INPUT_RE.test(value)) {
    apply(value);
  }
}

export function PosCartDiscount({
  currencyPrefix,
  discountType,
  discountValue,
  cartSubtotal,
  cartDiscount,
  inputRef,
  onSubmitShortcut,
  onTypeChange,
  onValueChange,
}: PosCartDiscountProps) {
  const { t } = useTranslation('pos');

  return (
    <div className="space-y-1.5 border-t border-zinc-950/10 pt-2.5 dark:border-white/10">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-zinc-600 dark:text-zinc-300">{t('cart.discount')}</span>
        <div className="flex items-center gap-1.5">
          <div className="inline-flex rounded-lg border border-zinc-950/10 bg-zinc-50 p-0.5 dark:border-white/10 dark:bg-white/5">
            <button
              type="button"
              onClick={() => onTypeChange('amount')}
              className={
                discountType === 'amount'
                  ? 'cursor-pointer rounded-md bg-zinc-950 px-2 py-0.5 text-[11px] font-semibold text-white dark:bg-white dark:text-zinc-950'
                  : 'cursor-pointer rounded-md px-2 py-0.5 text-[11px] font-medium text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white'
              }
            >
              {currencyPrefix.trim() || 'PKR'}
            </button>
            <button
              type="button"
              onClick={() => onTypeChange('pct')}
              className={
                discountType === 'pct'
                  ? 'cursor-pointer rounded-md bg-zinc-950 px-2 py-0.5 text-[11px] font-semibold text-white dark:bg-white dark:text-zinc-950'
                  : 'cursor-pointer rounded-md px-2 py-0.5 text-[11px] font-medium text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white'
              }
            >
              %
            </button>
          </div>
          <Input
            ref={inputRef}
            aria-label={t('cart.discount')}
            type="number"
            min="0"
            max={discountType === 'pct' ? '100' : undefined}
            step={discountType === 'pct' ? 'any' : '0.01'}
            isMono
            placeholder="0"
            value={discountValue}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && onSubmitShortcut) {
                e.preventDefault();
                onSubmitShortcut();
              }
            }}
            onChange={(e) => acceptDiscountInput(discountType, e.target.value, onValueChange)}
            className="h-7 w-24 text-end text-xs"
          />
        </div>
      </div>

      {cartDiscount > 0 && (
        <div className="flex items-center justify-between text-xs text-zinc-500 dark:text-zinc-400">
          <span>{t('cart.subtotalDiscount', { subtotal: formatDisplayCurrency(cartSubtotal, currencyPrefix) })}</span>
          <span className="font-mono-num text-emerald-700 dark:text-emerald-400" dir="ltr">
            -{formatDisplayCurrency(cartDiscount, currencyPrefix)}
          </span>
        </div>
      )}
    </div>
  );
}
