import { Minus, Plus, ShoppingCart, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { ParseKeys } from 'i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import { AsyncEntityCombobox } from '../../components/ui/async-entity-combobox';
import { Button } from '../../components/ui/button';
import type { ComboboxOption } from '../../components/ui/combobox';
import { Select } from '../../components/ui/select';
import type { SearchPartyHit } from '../masters/masters-search.api';
import { SettlementToggle } from '../sales/settlement-toggle';
import { PosCartDiscount } from './pos-cart-discount';
import type { PosCheckoutDraft } from './pos-cart-storage';
import { isInvalidPosTender, parsePosTendered } from './pos-checkout-payload';
import { PosCustomerCreditBadge, PosPaymentSection } from './pos-payment-section';

export interface PosCartLine {
  productId: string;
  name: string;
  unitPrice: number;
  qty: number;
}

export interface PosCartPanelProps {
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
  simulateOffline: boolean;
  hasPendingRetry: boolean;
  pendingRetryIsCredit: boolean;
  isBusy: boolean;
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

const mapCustomerOption = (c: SearchPartyHit): ComboboxOption => ({ value: c.id, label: c.businessName, description: c.accountNumber, keywords: `${c.accountNumber} ${c.phone}` });

export function PosCartPanel(props: PosCartPanelProps) {
  const {
    cart, cartSubtotal, cartDiscount, cartTotal, draft, activeBankCode, bankAccounts,
    allowPosCreditSales = true, isNamedCustomer, isOffline, openBalance, creditLimit, blockZeroCreditLimit, overrideCreditLimit,
    simulateOffline, hasPendingRetry, pendingRetryIsCredit, isBusy,
    onCustomerChange, onPatchDraft, onOverrideCreditLimitChange, onChangeQty, onRemoveItem, onCheckout,
  } = props;
  const { currencyPrefix } = useLocale();
  const { t } = useTranslation('pos');
  const isCredit = draft.saleType === 'credit';
  const showTopTill = !isCredit && bankAccounts.length > 0;
  const invalidTender = isInvalidPosTender(draft.tendered);
  const fullPaidOnCredit = isCredit && !invalidTender && cartTotal > 0 && parsePosTendered(draft.tendered) >= cartTotal;
  const creditBlockedOffline = hasPendingRetry ? (pendingRetryIsCredit && isOffline) : (isCredit && isOffline);
  const creditNeedsCustomer = isCredit && !isNamedCustomer;
  const disableCheckout = isBusy
    || (cart.length === 0 && !hasPendingRetry)
    || creditBlockedOffline
    || (!hasPendingRetry && (invalidTender || fullPaidOnCredit || creditNeedsCustomer));
  const customerFallback = draft.customerId && draft.customerName ? { value: draft.customerId, label: draft.customerName } : undefined;
  let submitLabel = isCredit ? t('cart.completeCreditSale') : t('cart.completeSale');

  if (hasPendingRetry) {
    submitLabel = t('cart.retryPreviousSale');
  }

  return (
    <div className="space-y-3 rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900/60">
      <div className="flex items-center justify-between">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-zinc-950 dark:text-white">
          <ShoppingCart className="size-4" /> {t('cart.heading', { count: cart.length })}
        </h3>
        <span className="font-mono-num text-base font-bold" dir="ltr">{formatDisplayCurrency(cartTotal, currencyPrefix)}</span>
      </div>

      {hasPendingRetry && (
        <p role="alert" className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
          {t('cart.pendingRetryHint')}
        </p>
      )}

      <fieldset disabled={hasPendingRetry} className="space-y-3 border-0 p-0 disabled:opacity-75">
      {allowPosCreditSales && (
        <SettlementToggle
          value={isCredit ? 'later' : 'now'}
          nowLabel={t('settlement.cash')}
          laterLabel={t('settlement.credit')}
          ariaLabel={t('settlement.label')}
          onChange={(next) => {
            if ((next === 'later') === isCredit) {
              return;
            }

            onPatchDraft(next === 'later' ? { saleType: 'credit', tendered: '' } : { saleType: 'paid' });
          }}
        />
      )}

      <div className={showTopTill ? 'grid grid-cols-1 gap-2 sm:grid-cols-2' : 'grid grid-cols-1 gap-2'}>
        <div className="relative">
          <AsyncEntityCombobox<SearchPartyHit>
            label={isCredit ? t('cart.customerRequired') : t('cart.customer')}
            entityType="customers"
            value={draft.customerId}
            fallbackOption={customerFallback}
            placeholder={t('cart.walkInPlaceholder')}
            mapOption={mapCustomerOption}
            onSelect={(val, hit) => onCustomerChange(val, hit)}
          />
          {isNamedCustomer && (
            <PosCustomerCreditBadge openBalance={openBalance} creditLimit={creditLimit} currencyPrefix={currencyPrefix} />
          )}
        </div>
        {showTopTill && (
          <Select
            label={t('cart.tillAccount')}
            value={activeBankCode}
            onChange={(val) => onPatchDraft({ bankAccountCode: val })}
            options={bankAccounts.map((b) => ({ value: b.code, label: b.name }))}
          />
        )}
      </div>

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

      <PosCartDiscount
        currencyPrefix={currencyPrefix}
        discountType={draft.discountType}
        discountValue={draft.discountValue}
        cartSubtotal={cartSubtotal}
        cartDiscount={cartDiscount}
        onTypeChange={(val) => onPatchDraft({ discountType: val })}
        onValueChange={(val) => onPatchDraft({ discountValue: val })}
      />

      <PosPaymentSection
        draft={draft}
        activeBankCode={activeBankCode}
        bankAccounts={bankAccounts}
        cartTotal={cartTotal}
        allowPosCreditSales={allowPosCreditSales}
        isNamedCustomer={isNamedCustomer}
        isOffline={isOffline}
        openBalance={openBalance}
        creditLimit={creditLimit}
        blockZeroCreditLimit={blockZeroCreditLimit}
        overrideCreditLimit={overrideCreditLimit}
        currencyPrefix={currencyPrefix}
        onPatchDraft={onPatchDraft}
        onOverrideCreditLimitChange={onOverrideCreditLimitChange}
      />
      </fieldset>

      <Button className="w-full" disabled={disableCheckout} onClick={onCheckout}>
        {simulateOffline && !isCredit && !hasPendingRetry ? (
          t('cart.queueOffline')
        ) : (
          <>
            {submitLabel} · <span dir="ltr">{formatDisplayCurrency(cartTotal, currencyPrefix)}</span>
          </>
        )}
      </Button>
    </div>
  );
}
