import { ShoppingCart, Trash2 } from 'lucide-react';
import { formatCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';

export interface PosCartLine {
  productId: string;
  name: string;
  unitPrice: number;
  qty: number;
}

export interface PosCartPanelProps {
  cart: PosCartLine[];
  cartTotal: number;
  paymentMode: string;
  tendered: string;
  simulateOffline: boolean;
  isBusy: boolean;
  onPaymentModeChange: (val: string) => void;
  onTenderedChange: (val: string) => void;
  onRemoveItem: (productId: string) => void;
  onCheckout: () => void;
}

export function PosCartPanel({
  cart,
  cartTotal,
  paymentMode,
  tendered,
  simulateOffline,
  isBusy,
  onPaymentModeChange,
  onTenderedChange,
  onRemoveItem,
  onCheckout,
}: PosCartPanelProps) {
  const { t } = useLocale();

  return (
    <div className="space-y-3 rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900/60">
      <div className="flex items-center justify-between">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-zinc-950 dark:text-white">
          <ShoppingCart className="size-4" /> Counter Cart ({cart.length})
        </h3>
        <span className="font-mono-num text-base font-bold">{formatCurrency(cartTotal, t.currencyPrefix)}</span>
      </div>

      {cart.map((item) => (
        <div key={item.productId} className="flex items-center justify-between gap-2 text-xs">
          <span className="truncate font-medium">
            {item.name} &times; {item.qty}
          </span>
          <div className="flex items-center gap-2">
            <span className="font-mono-num">{formatCurrency(item.unitPrice * item.qty, t.currencyPrefix)}</span>
            <button
              type="button"
              aria-label="Remove item"
              onClick={() => onRemoveItem(item.productId)}
              className="cursor-pointer text-zinc-400 hover:text-rose-500"
            >
              <Trash2 className="size-3.5" />
            </button>
          </div>
        </div>
      ))}

      <div className="grid grid-cols-2 gap-3 pt-2">
        <Select
          label="Payment"
          value={paymentMode}
          onChange={onPaymentModeChange}
          options={[
            { value: 'cash', label: 'Cash Till' },
            { value: 'card', label: 'Card / POS' },
            { value: 'online_wallet', label: 'JazzCash / EasyPaisa' },
          ]}
        />
        <Input
          label="Tendered"
          isMono
          value={tendered}
          onChange={(e) => onTenderedChange(e.target.value)}
          placeholder={String(cartTotal || 0)}
        />
      </div>

      <Button className="w-full" disabled={isBusy || cart.length === 0} onClick={onCheckout}>
        {simulateOffline ? 'Queue Offline Sale' : `Complete Sale · ${formatCurrency(cartTotal, t.currencyPrefix)}`}
      </Button>
    </div>
  );
}
