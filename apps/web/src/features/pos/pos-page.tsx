import { useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CloudOff, RefreshCw, Wifi, WifiOff } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { useLocale } from '../../app/locale-context';
import { invalidateLedgerQueries } from '../../app/query-keys';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { SectionHeader } from '../../components/ui/section-header';
import { Select } from '../../components/ui/select';
import { useActiveBankAccounts } from '../accounting/accounts.queries';
import { useSessionQuery } from '../auth/auth.queries';
import type { KhataOverviewResponse } from '../khata/khata.types';
import type { SearchProductHit } from '../masters/masters-search.api';
import { postPosCheckout, type PosReceiptDto } from './pos.api';
import { computePosCartTotals } from './pos-cart-totals';
import { PosCartPanel, type PosCartLine } from './pos-cart-panel';
import { PosCatalogPanel } from './pos-catalog-panel';
import { loadPosCart, reuseOrCreateClientOfflineId, savePosCart } from './pos-cart-storage';
import { PosQueueAttention } from './pos-queue-attention';
import { usePosOfflineSync } from './use-pos-offline-sync';
import { PosReceiptPreview } from './pos-receipt-preview';
import { apiErrorMessage } from '../../app/api-error-message';

export interface PosPageProps {
  data: KhataOverviewResponse;
}

export function PosPage({ data }: PosPageProps) {
  const { currencyPrefix } = useLocale();
  const { t } = useTranslation('pos');
  const qc = useQueryClient();
  const banksQuery = useActiveBankAccounts();
  const orgId = data.org.id;
  const userId = useSessionQuery().data?.user.id ?? '';
  const [cart, setCart] = useState<PosCartLine[]>(() => loadPosCart(orgId).cart);
  const clientOfflineIdRef = useRef<string | null>(loadPosCart(orgId).clientOfflineId);
  const [customerId, setCustomerId] = useState('');
  const [bankAccountCode, setBankAccountCode] = useState('');
  const [paymentMode, setPaymentMode] = useState('cash');
  const [taxRatePct, setTaxRatePct] = useState(0);
  const [discountType, setDiscountType] = useState<'amount' | 'pct'>('amount');
  const [discountValue, setDiscountValue] = useState('');
  const [tendered, setTendered] = useState('');
  const [simulateOffline, setSimulateOffline] = useState(false);
  const [lastReceipt, setLastReceipt] = useState<PosReceiptDto | null>(null);
  const [isBusy, setIsBusy] = useState(false);

  const offline = usePosOfflineSync(orgId, userId, setLastReceipt);

  useEffect(() => {
    savePosCart(orgId, { cart, clientOfflineId: clientOfflineIdRef.current });
  }, [orgId, cart]);

  const bankAccounts = banksQuery.data?.accounts ?? [];
  const activeBankCode = bankAccountCode || bankAccounts[0]?.code || '';
  const cartQtyById = useMemo(() => new Map(cart.map((item) => [item.productId, item.qty])), [cart]);
  const { parsedDiscount, subtotal: cartSubtotal, discount: cartDiscount, total: cartTotal } = computePosCartTotals(
    cart,
    discountType,
    discountValue,
    taxRatePct
  );

  function addToCart(prod: SearchProductHit) {
    setCart((prev) => {
      const idx = prev.findIndex((i) => i.productId === prod.id);

      return idx >= 0
        ? prev.map((item, i) => (i === idx ? { ...item, qty: item.qty + 1 } : item))
        : [...prev, { productId: prod.id, name: prod.name, unitPrice: prod.salePrice, qty: 1 }];
    });
  }

  function changeQty(productId: string, delta: number) {
    setCart((prev) => prev.map((i) => (i.productId === productId ? { ...i, qty: i.qty + delta } : i)).filter((i) => i.qty > 0));
  }

  function resetCart() {
    clientOfflineIdRef.current = null;
    setCart([]);
    setDiscountValue('');
    setTendered('');
  }

  async function handleCheckout() {
    if (cart.length === 0) {
      toast.error(t('page.toast.emptyCart'));

      return;
    }

    const clientOfflineId = reuseOrCreateClientOfflineId(clientOfflineIdRef.current);

    clientOfflineIdRef.current = clientOfflineId;
    savePosCart(orgId, { cart, clientOfflineId });
    const normalizedDiscount = discountType === 'pct' ? Math.min(parsedDiscount, 100) : Math.round(parsedDiscount * 100) / 100;
    const payload = {
      customerId: customerId || undefined,
      saleDate: data.today,
      paymentMode,
      bankAccountCode: activeBankCode || undefined,
      tenderedMajor: tendered.trim() || undefined,
      discountType: normalizedDiscount > 0 ? discountType : undefined,
      discountValue: normalizedDiscount > 0 ? normalizedDiscount : undefined,
      clientOfflineId,
      lines: cart.map((c) => ({ productId: c.productId, qty: c.qty, taxRatePct })),
    };

    if (simulateOffline || !navigator.onLine) {
      if (!userId) {
        toast.error(t('page.toast.queueUnavailable'));

        return;
      }

      offline.enqueue({ clientOfflineId, queuedAt: new Date().toISOString(), payload, summaryTotal: cartTotal });
      resetCart();
      toast.success(t('page.toast.queued'));

      return;
    }

    setIsBusy(true);

    try {
      const res = await postPosCheckout(payload);

      setLastReceipt(res.receipt);
      resetCart();
      invalidateLedgerQueries(qc);
      toast.success(t('page.toast.settled', { invoiceNumber: res.receipt.invoiceNumber, receiptNo: res.receipt.receiptVoucherNo }));
    } catch (error) {
      toast.error(apiErrorMessage(error));
    } finally {
      setIsBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <SectionHeader
        title={t('page.title')}
        subtitle={t('page.subtitle')}
        badge={
          <div className="flex items-center gap-2">
            <Select
              compact
              ariaLabel={t('page.taxRateLabel')}
              value={String(taxRatePct)}
              options={[
                { value: '0', label: t('page.tax.none') },
                { value: '18', label: t('page.tax.sales') },
                { value: '5', label: t('page.tax.reduced') },
              ]}
              className="w-[138px]"
              onChange={(next) => setTaxRatePct(Number(next) || 0)}
            />
            <Badge color={simulateOffline ? 'amber' : 'emerald'}>
              {simulateOffline ? <WifiOff className="size-3.5" /> : <Wifi className="size-3.5" />}
              {simulateOffline ? t('page.offlineMode') : t('page.online')}
            </Badge>
          </div>
        }
        actions={
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => setSimulateOffline((v) => !v)}>
              <CloudOff className="size-4" />
              <span>{simulateOffline ? t('page.goOnline') : t('page.offlineMode')}</span>
            </Button>
            {cart.length > 0 && (
              <Button size="sm" variant="outline" disabled={isBusy} onClick={resetCart}>
                <span>{t('page.clearCart')}</span>
              </Button>
            )}
            {offline.items.length > 0 && (
              <Button size="sm" disabled={isBusy || offline.isSyncing} onClick={() => void offline.sync()}>
                <RefreshCw className="size-4" />
                <span>{t('page.syncQueue', { count: offline.items.length })}</span>
              </Button>
            )}
          </div>
        }
      />

      <PosQueueAttention items={offline.items} onDiscard={offline.remove} />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <PosCatalogPanel cartQtyById={cartQtyById} currencyPrefix={currencyPrefix} onAdd={addToCart} />

        <div className="space-y-4 lg:col-span-5">
          <PosCartPanel
            cart={cart} cartSubtotal={cartSubtotal} cartDiscount={cartDiscount} cartTotal={cartTotal} customerId={customerId}
            bankAccountCode={activeBankCode} bankAccounts={bankAccounts} paymentMode={paymentMode}
            discountType={discountType} discountValue={discountValue}
            tendered={tendered} simulateOffline={simulateOffline} isBusy={isBusy}
            onCustomerChange={setCustomerId} onBankAccountChange={setBankAccountCode}
            onPaymentModeChange={setPaymentMode}
            onDiscountTypeChange={setDiscountType} onDiscountValueChange={setDiscountValue}
            onTenderedChange={setTendered}
            onChangeQty={changeQty} onRemoveItem={(id) => setCart((p) => p.filter((c) => c.productId !== id))}
            onCheckout={() => void handleCheckout()}
          />

          {lastReceipt && <PosReceiptPreview orgName={data.org.name} receipt={lastReceipt} />}
        </div>
      </div>
    </div>
  );
}
