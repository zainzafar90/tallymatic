import { Minus, Plus, ShoppingCart, Trash2, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { ParseKeys } from 'i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import { AsyncEntityCombobox } from '../../components/ui/async-entity-combobox';
import { Button } from '../../components/ui/button';
import type { ComboboxOption } from '../../components/ui/combobox';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import type { SearchPartyHit } from '../masters/masters-search.api';
import { PosCartDiscount } from './pos-cart-discount';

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
  customerId: string;
  bankAccountCode: string;
  bankAccounts: Array<{ code: string; name: string }>;
  paymentMode: string;
  discountType: 'amount' | 'pct';
  discountValue: string;
  tendered: string;
  simulateOffline: boolean;
  isBusy: boolean;
  onCustomerChange: (val: string) => void;
  onBankAccountChange: (val: string) => void;
  onPaymentModeChange: (val: string) => void;
  onDiscountTypeChange: (val: 'amount' | 'pct') => void;
  onDiscountValueChange: (val: string) => void;
  onTenderedChange: (val: string) => void;
  onChangeQty: (productId: string, delta: number) => void;
  onRemoveItem: (productId: string) => void;
  onCheckout: () => void;
}

export const PAYMENT_MODE_KEYS: Record<string, ParseKeys<'pos'>> = {
  cash: 'cart.payment.cash',
  card: 'cart.payment.card',
  online_wallet: 'cart.payment.online_wallet',
};

const mapCustomerOption = (c: SearchPartyHit): ComboboxOption => ({
  value: c.id,
  label: c.businessName,
  description: c.accountNumber,
  keywords: `${c.accountNumber} ${c.phone}`,
});

export function PosCartPanel({
  cart,
  cartSubtotal,
  cartDiscount,
  cartTotal,
  customerId,
  bankAccountCode,
  bankAccounts,
  paymentMode,
  discountType,
  discountValue,
  tendered,
  simulateOffline,
  isBusy,
  onCustomerChange,
  onBankAccountChange,
  onPaymentModeChange,
  onDiscountTypeChange,
  onDiscountValueChange,
  onTenderedChange,
  onChangeQty,
  onRemoveItem,
  onCheckout,
}: PosCartPanelProps) {
  const { currencyPrefix } = useLocale();
  const { t } = useTranslation('pos');

  return (
    <div className="space-y-3 rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900/60">
      <div className="flex items-center justify-between">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-zinc-950 dark:text-white">
          <ShoppingCart className="size-4" /> {t('cart.heading', { count: cart.length })}
        </h3>
        <span className="font-mono-num text-base font-bold" dir="ltr">{formatDisplayCurrency(cartTotal, currencyPrefix)}</span>
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <div className="relative">
          <AsyncEntityCombobox<SearchPartyHit>
            label={t('cart.customer')}
            entityType="customers"
            value={customerId}
            placeholder={t('cart.walkInPlaceholder')}
            mapOption={mapCustomerOption}
            onSelect={(val) => onCustomerChange(val)}
          />
          {customerId && (
            <button
              type="button"
              onClick={() => onCustomerChange('')}
              className="mt-1 inline-flex cursor-pointer items-center gap-1 text-[11px] font-medium text-zinc-500 hover:text-zinc-900 dark:hover:text-white"
            >
              <X className="size-3" /> {t('cart.resetWalkIn')}
            </button>
          )}
        </div>
        {bankAccounts.length > 0 && (
          <Select
            label={t('cart.tillAccount')}
            value={bankAccountCode}
            onChange={onBankAccountChange}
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
        discountType={discountType}
        discountValue={discountValue}
        cartSubtotal={cartSubtotal}
        cartDiscount={cartDiscount}
        onTypeChange={onDiscountTypeChange}
        onValueChange={onDiscountValueChange}
      />

      <div className="grid grid-cols-2 gap-3 pt-1">
        <Select
          label={t('cart.paymentMethod')}
          value={paymentMode}
          onChange={onPaymentModeChange}
          options={[
            { value: 'cash', label: t('cart.payment.cash') },
            { value: 'card', label: t('cart.payment.card') },
            { value: 'online_wallet', label: t('cart.payment.online_wallet') },
          ]}
        />
        <Input
          label={t('cart.amountReceived')}
          isMono
          value={tendered}
          onChange={(e) => onTenderedChange(e.target.value)}
          placeholder={String(cartTotal || 0)}
        />
      </div>

      <Button className="w-full" disabled={isBusy || cart.length === 0} onClick={onCheckout}>
        {simulateOffline ? (
          t('cart.queueOffline')
        ) : (
          <>
            {t('cart.completeSale')} · <span dir="ltr">{formatDisplayCurrency(cartTotal, currencyPrefix)}</span>
          </>
        )}
      </Button>
    </div>
  );
}
