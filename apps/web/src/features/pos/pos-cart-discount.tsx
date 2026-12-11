import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { Input } from '../../components/ui/input';

export interface PosCartDiscountProps {
  currencyPrefix: string;
  discountType: 'amount' | 'pct';
  discountValue: string;
  notes: string;
  cartSubtotal: number;
  cartDiscount: number;
  onSubmitShortcut?: () => void;
  onTypeChange: (val: 'amount' | 'pct') => void;
  onValueChange: (val: string) => void;
  onNotesChange: (val: string) => void;
}

const FLAT_INPUT_RE = /^\d*(\.\d{0,2})?$/;

const ACTIVE_PILL_CLS = 'inline-flex h-6 min-w-7 cursor-pointer items-center justify-center rounded-md bg-zinc-950 px-2 text-[11px] font-semibold text-white transition-colors hover:bg-zinc-800 dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200';
const IDLE_PILL_CLS = 'inline-flex h-6 min-w-7 cursor-pointer items-center justify-center rounded-md px-2 text-[11px] font-semibold text-zinc-600 transition-colors hover:bg-zinc-200/70 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-white/10 dark:hover:text-white';

function acceptDiscountInput(type: 'amount' | 'pct', value: string, apply: (val: string) => void): void {
  if (type === 'pct' || FLAT_INPUT_RE.test(value)) {
    apply(value);
  }
}

export function PosCartDiscount({
  currencyPrefix,
  discountType,
  discountValue,
  notes,
  cartSubtotal,
  cartDiscount,
  onSubmitShortcut,
  onTypeChange,
  onValueChange,
  onNotesChange,
}: PosCartDiscountProps) {
  const { t } = useTranslation('pos');

  return (
    <div className="space-y-1.5 border-t border-zinc-950/10 pt-2.5 dark:border-white/10">
      <div className="flex items-center justify-between gap-2">
        <span className="shrink-0 whitespace-nowrap text-xs font-medium text-zinc-600 dark:text-zinc-300">
          {t('cart.discount')}
        </span>
        <div className="flex shrink-0 items-center gap-1.5">
          <div className="inline-flex rounded-lg border border-zinc-950/10 bg-zinc-50 p-0.5 dark:border-white/10 dark:bg-white/5">
            <button
              type="button"
              onClick={() => onTypeChange('amount')}
              className={discountType === 'amount' ? ACTIVE_PILL_CLS : IDLE_PILL_CLS}
            >
              {currencyPrefix.trim() || 'PKR'}
            </button>
            <button
              type="button"
              onClick={() => onTypeChange('pct')}
              className={discountType === 'pct' ? ACTIVE_PILL_CLS : IDLE_PILL_CLS}
            >
              %
            </button>
          </div>
          <div className="w-24 shrink-0">
            <Input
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
              className="h-7 text-end text-xs"
            />
          </div>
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

      <Input
        aria-label={t('cart.notes')}
        placeholder={t('cart.notesPlaceholder')}
        value={notes}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && onSubmitShortcut) {
            e.preventDefault();
            onSubmitShortcut();
          }
        }}
        onChange={(e) => onNotesChange(e.target.value)}
        className="h-7 text-xs"
      />
    </div>
  );
}
