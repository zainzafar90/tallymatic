import type { RefObject } from 'react';
import { ScanBarcode, ShoppingCart } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import type { SearchPartyHit } from '../masters/masters-search.api';
import type { PriceListOptionDto } from '../masters/masters.types';
import { SettlementToggle } from '../sales/settlement-toggle';
import { PosCartCustomer } from './pos-cart-customer';
import { PosCartDiscount } from './pos-cart-discount';
import type { PosCheckoutDraft } from './pos-cart-storage';
import { PosCartLines, PosCheckoutFooter } from './pos-checkout-footer';
import { isInvalidPosTender, parsePosTendered } from './pos-checkout-payload';
import { PosHandheldPayment } from './pos-handheld-payment';
import { PosPaymentSection } from './pos-payment-section';

export interface PosCartLine {
  productId: string;
  name: string;
  unitPrice: number;
  unitPriceMinor?: string;
  defaultDiscountBps?: number;
  qty: number;
}

export interface PosCartPanelProps {
  layout: 'workstation' | 'handheld';
  cart: PosCartLine[];
  cartSubtotal: number;
  cartDiscount: number;
  cartTotal: number;
  draft: PosCheckoutDraft;
  activeBankCode: string;
  bankAccounts: Array<{ code: string; name: string }>;
  priceLists?: PriceListOptionDto[];
  activePriceListName?: string | null;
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
  pricingState?: 'loading' | 'unavailable' | 'ready';
  tenderInputRef?: RefObject<HTMLInputElement | null>;
  onCustomerChange: (val: string, hit?: SearchPartyHit) => void;
  onPatchDraft: (patch: Partial<PosCheckoutDraft>) => void;
  onOverrideCreditLimitChange: (val: boolean) => void;
  onChangeQty: (productId: string, delta: number) => void;
  onRemoveItem: (productId: string) => void;
  onCartEmptied: () => void;
  onCheckout: () => void;
}

/* Sits just above the 67px mobile bottom nav */
const HANDHELD_FOOTER_CLS = 'sticky bottom-[calc(67px+env(safe-area-inset-bottom))] z-10 bg-zinc-50 shadow-[0_-8px_16px_-12px_rgb(0_0_0/0.25)] dark:bg-zinc-900';

export function PosCartPanel(props: PosCartPanelProps) {
  const {
    layout, cart, cartSubtotal, cartDiscount, cartTotal, draft, activeBankCode, bankAccounts, priceLists, activePriceListName,
    allowPosCreditSales = true, isNamedCustomer, isOffline, openBalance, creditLimit, blockZeroCreditLimit, overrideCreditLimit,
    hasPendingRetry, pendingRetryIsCredit, isBusy, tenderInputRef,
    onCustomerChange, onPatchDraft, onOverrideCreditLimitChange, onChangeQty, onRemoveItem, onCartEmptied, onCheckout,
  } = props;
  const { currencyPrefix } = useLocale();
  const { t } = useTranslation('pos');
  const isHandheld = layout === 'handheld';
  const isCredit = draft.saleType === 'credit';
  const showTopTill = !isCredit && bankAccounts.length > 0;
  const invalidTender = isInvalidPosTender(draft.tendered);
  const paidNow = parsePosTendered(draft.tendered);
  const changeDue = !isCredit && !invalidTender && cartTotal > 0 && paidNow > cartTotal ? paidNow - cartTotal : 0;
  const fullPaidOnCredit = isCredit && !invalidTender && cartTotal > 0 && paidNow >= cartTotal;
  const creditBlockedOffline = hasPendingRetry ? (pendingRetryIsCredit && isOffline) : (isCredit && isOffline);
  const creditNeedsCustomer = isCredit && !isNamedCustomer;
  const waitingForPrices = !hasPendingRetry && props.pricingState && props.pricingState !== 'ready';
  const disableCheckout = isBusy
    || Boolean(waitingForPrices)
    || (cart.length === 0 && !hasPendingRetry)
    || creditBlockedOffline
    || (!hasPendingRetry && (invalidTender || fullPaidOnCredit || creditNeedsCustomer));
  let submitLabel = isCredit ? t('cart.completeCreditSale') : t('cart.completeSale');

  if (hasPendingRetry) {
    submitLabel = t('cart.retryPreviousSale');
  }

  function handleShortcutSubmit() {
    if (!disableCheckout) {
      onCheckout();
    }
  }

  function renderPaymentSection(onSubmitShortcut: () => void) {
    return (
      <PosPaymentSection
        draft={draft} activeBankCode={activeBankCode} bankAccounts={bankAccounts} cartTotal={cartTotal}
        allowPosCreditSales={allowPosCreditSales} isNamedCustomer={isNamedCustomer} isOffline={isOffline}
        openBalance={openBalance} creditLimit={creditLimit} blockZeroCreditLimit={blockZeroCreditLimit}
        overrideCreditLimit={overrideCreditLimit} currencyPrefix={currencyPrefix} tenderInputRef={tenderInputRef}
        onSubmitShortcut={onSubmitShortcut} onPatchDraft={onPatchDraft}
        onOverrideCreditLimitChange={onOverrideCreditLimitChange}
      />
    );
  }

  return (
    <section
      data-pos-cart-layout={layout}
      className={`flex min-w-0 flex-col rounded-xl border border-zinc-950/10 bg-white shadow-2xs @container dark:border-white/10 dark:bg-zinc-900/60 ${isHandheld ? '' : 'min-h-0'}`}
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
            priceLists={priceLists} activePriceListName={activePriceListName}
            isCredit={isCredit} showTopTill={showTopTill} isNamedCustomer={isNamedCustomer}
            openBalance={openBalance} creditLimit={creditLimit} currencyPrefix={currencyPrefix}
            onCustomerChange={onCustomerChange} onPatchDraft={onPatchDraft}
          />
        </fieldset>
      </div>

      <div
        data-pos-cart-body="true"
        className={`flex flex-col gap-3 px-4 py-3 ${isHandheld ? '' : 'min-h-0 flex-1 overflow-y-auto overscroll-contain'}`}
      >
        {hasPendingRetry && (
          <p role="alert" className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
            {t('cart.pendingRetryHint')}
          </p>
        )}

        {cart.length > 0 && (
          <fieldset disabled={hasPendingRetry} className="min-w-0 space-y-3 border-0 p-0 disabled:opacity-75">
            <PosCartLines
              cart={cart} currencyPrefix={currencyPrefix}
              onChangeQty={onChangeQty} onRemoveItem={onRemoveItem} onEmptied={onCartEmptied} stacked={isHandheld}
            />
            <PosCartDiscount
              currencyPrefix={currencyPrefix} discountType={draft.discountType} discountValue={draft.discountValue}
              notes={draft.notes} cartSubtotal={cartSubtotal} cartDiscount={cartDiscount}
              onSubmitShortcut={handleShortcutSubmit}
              onTypeChange={(val) => onPatchDraft({ discountType: val })}
              onValueChange={(val) => onPatchDraft({ discountValue: val })}
              onNotesChange={(val) => onPatchDraft({ notes: val })}
            />
          </fieldset>
        )}

        {cart.length === 0 && (
          <div data-pos-empty-cart="true" className="flex flex-1 flex-col items-center justify-center gap-1.5 py-8 text-center text-zinc-400 dark:text-zinc-500">
            <ScanBarcode className="size-6 stroke-[1.5]" />
            <p className="text-xs font-medium">{t('cart.emptyHint')}</p>
          </div>
        )}
      </div>

      <footer className={`shrink-0 space-y-2.5 rounded-b-xl border-t border-zinc-950/10 p-3.5 dark:border-white/10 ${isHandheld ? HANDHELD_FOOTER_CLS : 'bg-zinc-50/80 dark:bg-zinc-950/40'}`}>
        {isHandheld ? (
          <PosHandheldPayment
            draft={draft} currencyPrefix={currencyPrefix} disabled={hasPendingRetry}
            needsAttention={creditBlockedOffline || (!hasPendingRetry && (invalidTender || fullPaidOnCredit || creditNeedsCustomer))}
            renderSection={renderPaymentSection}
          />
        ) : (
          <fieldset disabled={hasPendingRetry} className="min-w-0 border-0 p-0 disabled:opacity-75">
            {renderPaymentSection(handleShortcutSubmit)}
          </fieldset>
        )}

        {waitingForPrices && (
          <p role="status" className="text-xs text-amber-800 dark:text-amber-300">
            {props.pricingState === 'loading' ? t('cart.checkingPrices') : t('cart.pricesUnavailable')}
          </p>
        )}

        <PosCheckoutFooter
          submitLabel={submitLabel} cartTotal={cartTotal} changeDue={changeDue} currencyPrefix={currencyPrefix}
          isOfflineQueue={isOffline && !isCredit && !hasPendingRetry}
          isBusy={isBusy} disabled={disableCheckout} onCheckout={onCheckout}
        />
      </footer>
    </section>
  );
}
