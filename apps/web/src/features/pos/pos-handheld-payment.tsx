import { useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { ParseKeys } from 'i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { Button } from '../../components/ui/button';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import type { PosCheckoutDraft } from './pos-cart-storage';
import { isInvalidPosTender, parsePosTendered } from './pos-checkout-payload';
import { PAYMENT_MODE_KEYS } from './pos-payment-modes';

export interface PosHandheldPaymentProps {
  draft: PosCheckoutDraft;
  currencyPrefix: string;
  needsAttention: boolean;
  disabled: boolean;
  renderSection: (onDone: () => void) => ReactNode;
}

const SUMMARY_CLS = 'flex w-full cursor-pointer items-center gap-3 rounded-lg border bg-white px-3 py-2 text-start disabled:cursor-default disabled:opacity-75 dark:bg-zinc-900';
const CALM_CLS = 'border-zinc-950/10 dark:border-white/10';
const ALERT_CLS = 'border-amber-500/60 dark:border-amber-500/50';

export function PosHandheldPayment({ draft, currencyPrefix, needsAttention, disabled, renderSection }: PosHandheldPaymentProps) {
  const { t } = useTranslation('pos');
  const [isOpen, setIsOpen] = useState(false);
  const isCredit = draft.saleType === 'credit';
  const modeKey: ParseKeys<'pos'> = isCredit ? 'cart.payment.credit' : (PAYMENT_MODE_KEYS[draft.paymentMode] ?? 'cart.payment.cash');
  const hasAmount = draft.tendered.trim() !== '' && !isInvalidPosTender(draft.tendered);
  const amountText = hasAmount ? formatDisplayCurrency(parsePosTendered(draft.tendered), currencyPrefix) : t('cart.exactAmount');

  return (
    <>
      <button
        type="button"
        data-pos-payment-summary="true"
        data-attention={needsAttention || undefined}
        disabled={disabled}
        onClick={() => setIsOpen(true)}
        className={`${SUMMARY_CLS} ${needsAttention ? ALERT_CLS : CALM_CLS}`}
      >
        <span className="min-w-0 flex-1">
          <span className="block text-[11px] text-zinc-500 dark:text-zinc-400">{t('cart.paymentHeading')}</span>
          <span className="block truncate text-sm font-medium text-zinc-950 dark:text-white">{t(modeKey)}</span>
        </span>
        <span className="font-mono-num text-sm text-zinc-700 dark:text-zinc-300" dir="ltr">
          {isCredit && !hasAmount ? null : amountText}
        </span>
        <ChevronRight className="size-4 shrink-0 text-zinc-400 rtl:rotate-180" />
      </button>

      <SheetDialog isOpen={isOpen} title={t('cart.paymentHeading')} size="md" onClose={() => setIsOpen(false)}>
        <div data-pos-payment-sheet="true" className="space-y-4">
          {renderSection(() => setIsOpen(false))}
          <Button className="w-full" data-pos-payment-done="true" onClick={() => setIsOpen(false)}>
            {t('cart.paymentDone')}
          </Button>
        </div>
      </SheetDialog>
    </>
  );
}
