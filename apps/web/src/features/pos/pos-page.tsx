import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CloudOff, RefreshCw, Wifi, WifiOff } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { useLocale } from '../../app/locale-context';
import { invalidateLedgerQueries } from '../../app/query-keys';
import { useDebouncedValue } from '../../app/use-debounced-value';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { SectionHeader } from '../../components/ui/section-header';
import { Select } from '../../components/ui/select';
import { useActiveBankAccounts } from '../accounting/accounts.queries';
import type { KhataOverviewResponse } from '../khata/khata.types';
import { useMastersSearch, type SearchProductHit } from '../masters/masters-search.api';
import { postPosCheckout, type PosReceiptDto } from './pos.api';
import { PosCartPanel, type PosCartLine } from './pos-cart-panel';
import { PosCatalogGrid } from './pos-catalog-grid';
import { loadOfflinePosQueue, saveOfflinePosQueue, type QueuedPosOrder } from './pos-offline-queue';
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
  const [search, setSearch] = useState('');
  const [cart, setCart] = useState<PosCartLine[]>([]);
  const [customerId, setCustomerId] = useState('');
  const [bankAccountCode, setBankAccountCode] = useState('');
  const [paymentMode, setPaymentMode] = useState('cash');
  const [taxRatePct, setTaxRatePct] = useState(0);
  const [tendered, setTendered] = useState('');
  const [simulateOffline, setSimulateOffline] = useState(false);
  const [queue, setQueue] = useState<QueuedPosOrder[]>(() => loadOfflinePosQueue());
  const [lastReceipt, setLastReceipt] = useState<PosReceiptDto | null>(null);
  const [isBusy, setIsBusy] = useState(false);

  useEffect(() => {
    saveOfflinePosQueue(queue);
  }, [queue]);

  const bankAccounts = banksQuery.data?.accounts ?? [];
  const activeBankCode = bankAccountCode || bankAccounts[0]?.code || '';
  const debouncedSearch = useDebouncedValue(search, 150);
  const catalogQuery = useMastersSearch<SearchProductHit>('products', debouncedSearch, true, 40, { inStock: true });
  const catalog = catalogQuery.data?.items ?? [];
  const cartTotal =
    cart.reduce((sum, item) => {
      const net = Math.round(item.unitPrice * item.qty * 100);

      return sum + net + Math.floor((net * Math.round(taxRatePct * 100) + 5000) / 10000);
    }, 0) / 100;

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

  async function handleCheckout() {
    if (cart.length === 0) {
      toast.error(t('page.toast.emptyCart'));

      return;
    }

    const clientOfflineId = `pos-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    const payload = {
      customerId: customerId || undefined, saleDate: data.today, paymentMode,
      bankAccountCode: activeBankCode || undefined, tenderedMajor: tendered.trim() || undefined,
      clientOfflineId, lines: cart.map((c) => ({ productId: c.productId, qty: c.qty, taxRatePct })),
    };

    if (simulateOffline || !navigator.onLine) {
      setQueue((prev) => [...prev, { clientOfflineId, queuedAt: new Date().toISOString(), payload, summaryTotal: cartTotal }]);
      setCart([]);
      setTendered('');
      toast.success(t('page.toast.queued'));

      return;
    }

    setIsBusy(true);

    try {
      const res = await postPosCheckout(payload);

      setLastReceipt(res.receipt);
      setCart([]);
      setTendered('');
      invalidateLedgerQueries(qc);
      toast.success(t('page.toast.settled', { invoiceNumber: res.receipt.invoiceNumber, receiptNo: res.receipt.receiptVoucherNo }));
    } catch (error) {
      toast.error(apiErrorMessage(error));
    } finally {
      setIsBusy(false);
    }
  }

  async function handleSyncQueue() {
    if (queue.length === 0) {
      return;
    }

    setIsBusy(true);
    const remaining: QueuedPosOrder[] = [];
    let synced = 0;

    for (const item of queue) {
      try {
        const res = await postPosCheckout(item.payload);

        setLastReceipt(res.receipt);
        synced += 1;
      } catch {
        remaining.push(item);
      }
    }

    setQueue(remaining);
    setIsBusy(false);

    if (synced > 0) {
      invalidateLedgerQueries(qc);
      toast.success(t('page.toast.synced', { count: synced }));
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
            {queue.length > 0 && (
              <Button size="sm" disabled={isBusy} onClick={() => void handleSyncQueue()}>
                <RefreshCw className="size-4" />
                <span>{t('page.syncQueue', { count: queue.length })}</span>
              </Button>
            )}
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="space-y-3 lg:col-span-7">
          <Input placeholder={t('page.searchPlaceholder')} value={search} onChange={(e) => setSearch(e.target.value)} />
          <PosCatalogGrid catalog={catalog} currencyPrefix={currencyPrefix} onAdd={addToCart} />
        </div>

        <div className="space-y-4 lg:col-span-5">
          <PosCartPanel
            cart={cart} cartTotal={cartTotal} customerId={customerId}
            bankAccountCode={activeBankCode} bankAccounts={bankAccounts} paymentMode={paymentMode}
            tendered={tendered} simulateOffline={simulateOffline} isBusy={isBusy}
            onCustomerChange={setCustomerId} onBankAccountChange={setBankAccountCode}
            onPaymentModeChange={setPaymentMode} onTenderedChange={setTendered}
            onChangeQty={changeQty} onRemoveItem={(id) => setCart((p) => p.filter((c) => c.productId !== id))}
            onCheckout={() => void handleCheckout()}
          />

          {lastReceipt && <PosReceiptPreview orgName={data.org.name} receipt={lastReceipt} />}
        </div>
      </div>
    </div>
  );
}
