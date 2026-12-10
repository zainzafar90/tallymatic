import { useEffect, useRef, type RefObject } from 'react';
import { ScanBarcode, ShoppingCart } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { ParseKeys } from 'i18next';
import type { BranchOption } from '../../app/active-branch';
import { formatDisplayCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import type { SearchPartyHit } from '../masters/masters-search.api';
import { SettlementToggle } from '../sales/settlement-toggle';
import type { PosReceiptDto } from './pos.api';
import { PosCartCustomer } from './pos-cart-customer';
import { PosCartDiscount } from './pos-cart-discount';
import type { PosCheckoutDraft } from './pos-cart-storage';
import { PosCartLines, PosCheckoutFooter } from './pos-checkout-footer';
import { isInvalidPosTender, parsePosTendered } from './pos-checkout-payload';
import { PosPaymentSection } from './pos-payment-section';
import { PosReceiptPreview } from './pos-receipt-preview';

export interface PosCartLine {
  productId: string;
  name: string;
  unitPrice: number;
  qty: number;
}

export interface PosCartPanelProps {
  orgName?: string;
  cart: PosCartLine[];
  cartSubtotal: number;
  cartDiscount: number;
  cartTotal: number;
  draft: PosCheckoutDraft;
  activeBankCode: string;
  bankAccounts: Array<{ code: string; name: string }>;
  allowPosCreditSales?: boolean;
  isNamedCustomer: boolean;
  isOffline: boolean;
  openBalance?: number;
  creditLimit: number;
  blockZeroCreditLimit?: boolean;
  overrideCreditLimit: boolean;
  hasPendingRetry: boolean;
  pendingRetryIsCredit: boolean;
  isBusy: boolean;
  lastReceipt?: PosReceiptDto | null;
  receiptBranch?: BranchOption | null;
  discountInputRef?: RefObject<HTMLInputElement | null>;
  tenderInputRef?: RefObject<HTMLInputElement | null>;
  onCustomerChange: (val: string, hit?: SearchPartyHit) => void;
  onPatchDraft: (patch: Partial<PosCheckoutDraft>) => void;
  onOverrideCreditLimitChange: (val: boolean) => void;
  onChangeQty: (productId: string, delta: number) => void;
  onRemoveItem: (productId: string) => void;
  onCheckout: () => void;
}

export const PAYMENT_MODE_KEYS: Record<string, ParseKeys<'pos'>> = {
  cash: 'cart.payment.cash',
  card: 'cart.payment.card',
  online_wallet: 'cart.payment.online_wallet',
  credit: 'cart.payment.credit',
};

export function PosCartPanel(props: PosCartPanelProps) {
  const {
    orgName = '', cart, cartSubtotal, cartDiscount, cartTotal, draft, activeBankCode, bankAccounts,
    allowPosCreditSales = true, isNamedCustomer, isOffline, openBalance, creditLimit, blockZeroCreditLimit, overrideCreditLimit,
    hasPendingRetry, pendingRetryIsCredit, isBusy, lastReceipt = null, receiptBranch = null, discountInputRef, tenderInputRef,
    onCustomerChange, onPatchDraft, onOverrideCreditLimitChange, onChangeQty, onRemoveItem, onCheckout,
  } = props;
  const { currencyPrefix } = useLocale();
  const { t } = useTranslation('pos');
  const cartBodyRef = useRef<HTMLDivElement>(null);
  const isCredit = draft.saleType === 'credit';
  const showTopTill = !isCredit && bankAccounts.length > 0;
  const invalidTender = isInvalidPosTender(draft.tendered);
  const paidNow = parsePosTendered(draft.tendered);
  const changeDue = !isCredit && !invalidTender && cartTotal > 0 && paidNow > cartTotal ? paidNow - cartTotal : 0;
  const fullPaidOnCredit = isCredit && !invalidTender && cartTotal > 0 && paidNow >= cartTotal;
  const creditBlockedOffline = hasPendingRetry ? (pendingRetryIsCredit && isOffline) : (isCredit && isOffline);
  const creditNeedsCustomer = isCredit && !isNamedCustomer;
  const disableCheckout = isBusy
    || (cart.length === 0 && !hasPendingRetry)
    || creditBlockedOffline
    || (!hasPendingRetry && (invalidTender || fullPaidOnCredit || creditNeedsCustomer));
  const lastReceiptId = lastReceipt?.invoiceId ?? null;
  let submitLabel = isCredit ? t('cart.completeCreditSale') : t('cart.completeSale');

  if (hasPendingRetry) {
    submitLabel = t('cart.retryPreviousSale');
  }

  useEffect(() => {
    if (cart.length === 0 && cartBodyRef.current) {
      cartBodyRef.current.scrollTop = 0;
    }
  }, [cart.length, lastReceiptId]);

  function handleShortcutSubmit() {
    if (!disableCheckout) {
      onCheckout();
    }
  }

  return (
    <section
      id="pos-cart"
      className="flex min-w-0 scroll-mt-36 flex-col rounded-xl border border-zinc-950/10 bg-white shadow-2xs @container lg:min-h-0 dark:border-white/10 dark:bg-zinc-900/60"
    >
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-zinc-950/5 px-4 py-2.5 dark:border-white/10">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-zinc-950 dark:text-white">
          <ShoppingCart className="size-4" />
          <span>{t('cart.heading', { count: cart.length })}</span>
        </h2>

        {allowPosCreditSales ? (
          <SettlementToggle
            value={isCredit ? 'later' : 'now'}
            nowLabel={t('settlement.cash')}
            laterLabel={t('settlement.credit')}
            ariaLabel={t('settlement.label')}
            disabled={hasPendingRetry}
            onChange={(next) => {
              if ((next === 'later') === isCredit) {
                return;
              }

              onPatchDraft(next === 'later' ? { saleType: 'credit', tendered: '' } : { saleType: 'paid' });
            }}
          />
        ) : (
          <span className="font-mono-num text-sm font-bold text-zinc-950 dark:text-white" dir="ltr">
            {formatDisplayCurrency(cartTotal, currencyPrefix)}
          </span>
        )}
      </header>

      <div className="shrink-0 border-b border-zinc-950/5 px-4 py-2.5 dark:border-white/10">
        <fieldset disabled={hasPendingRetry} className="min-w-0 border-0 p-0 disabled:opacity-75">
          <PosCartCustomer
            draft={draft} activeBankCode={activeBankCode} bankAccounts={bankAccounts}
            isCredit={isCredit} showTopTill={showTopTill} isNamedCustomer={isNamedCustomer}
            openBalance={openBalance} creditLimit={creditLimit} currencyPrefix={currencyPrefix}
            onCustomerChange={onCustomerChange} onPatchDraft={onPatchDraft}
          />
        </fieldset>
      </div>

      <div
        ref={cartBodyRef}
        data-pos-cart-body="true"
        className="flex flex-col gap-3 px-4 py-3 lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:overscroll-contain"
      >
        {hasPendingRetry && (
          <p role="alert" className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
            {t('cart.pendingRetryHint')}
          </p>
        )}

        {cart.length > 0 && (
          <fieldset disabled={hasPendingRetry} className="min-w-0 space-y-3 border-0 p-0 disabled:opacity-75">
            <PosCartLines cart={cart} currencyPrefix={currencyPrefix} onChangeQty={onChangeQty} onRemoveItem={onRemoveItem} />
            <PosCartDiscount
              currencyPrefix={currencyPrefix} discountType={draft.discountType} discountValue={draft.discountValue}
              cartSubtotal={cartSubtotal} cartDiscount={cartDiscount} inputRef={discountInputRef}
              onSubmitShortcut={handleShortcutSubmit}
              onTypeChange={(val) => onPatchDraft({ discountType: val })}
              onValueChange={(val) => onPatchDraft({ discountValue: val })}
            />
          </fieldset>
        )}

        {cart.length === 0 && lastReceipt && (
          <div data-pos-last-receipt="true">
            <PosReceiptPreview orgName={orgName} branch={receiptBranch} receipt={lastReceipt} />
          </div>
        )}

        {cart.length === 0 && !lastReceipt && (
          <div data-pos-empty-cart="true" className="flex flex-1 flex-col items-center justify-center gap-1.5 py-8 text-center text-zinc-400 dark:text-zinc-500">
            <ScanBarcode className="size-6 stroke-[1.5]" />
            <p className="text-xs font-medium">{t('cart.emptyHint')}</p>
          </div>
        )}
      </div>

      <footer className="shrink-0 space-y-2.5 rounded-b-xl border-t border-zinc-950/10 bg-zinc-50/80 p-3.5 dark:border-white/10 dark:bg-zinc-950/40">
        <fieldset disabled={hasPendingRetry} className="min-w-0 border-0 p-0 disabled:opacity-75">
          <PosPaymentSection
            draft={draft} activeBankCode={activeBankCode} bankAccounts={bankAccounts} cartTotal={cartTotal}
            allowPosCreditSales={allowPosCreditSales} isNamedCustomer={isNamedCustomer} isOffline={isOffline}
            openBalance={openBalance} creditLimit={creditLimit} blockZeroCreditLimit={blockZeroCreditLimit}
            overrideCreditLimit={overrideCreditLimit} currencyPrefix={currencyPrefix} tenderInputRef={tenderInputRef}
            onSubmitShortcut={handleShortcutSubmit} onPatchDraft={onPatchDraft}
            onOverrideCreditLimitChange={onOverrideCreditLimitChange}
          />
        </fieldset>

        <PosCheckoutFooter
          submitLabel={submitLabel} cartTotal={cartTotal} changeDue={changeDue} currencyPrefix={currencyPrefix}
          isOfflineQueue={isOffline && !isCredit && !hasPendingRetry}
          isBusy={isBusy} disabled={disableCheckout} onCheckout={onCheckout}
        />
      </footer>
    </section>
  );
}
