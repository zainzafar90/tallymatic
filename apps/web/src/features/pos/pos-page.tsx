import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CloudOff, Plus, RefreshCw, Wifi, WifiOff } from 'lucide-react';
import { toast } from 'sonner';
import { formatCurrency } from '../../app/format-currency';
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
import { loadOfflinePosQueue, saveOfflinePosQueue, type QueuedPosOrder } from './pos-offline-queue';
import { PosReceiptPreview } from './pos-receipt-preview';

export interface PosPageProps {
  data: KhataOverviewResponse;
}

export function PosPage({ data }: PosPageProps) {
  const { t } = useLocale();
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
  const catalogQuery = useMastersSearch<SearchProductHit>('products', debouncedSearch, true, 40);
  const catalog = (catalogQuery.data?.items ?? []).filter((p) => p.stockOnHand > 0);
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
      toast.error('Add at least one item to cart');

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
      toast.success('Queued offline — will sync automatically when back online');

      return;
    }

    setIsBusy(true);

    try {
      const res = await postPosCheckout(payload);

      setLastReceipt(res.receipt);
      setCart([]);
      setTendered('');
      invalidateLedgerQueries(qc);
      toast.success(`Counter Sale ${res.receipt.invoiceNumber} settled (${res.receipt.receiptVoucherNo})`);
    } catch (error) {
      toast.error((error as Error).message);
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
      toast.success(`Synced ${synced} offline sale(s)`);
    }
  }

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Point of Sale Counter"
        subtitle="Fast counter checkout with automatic stock cost, warranty dates, and offline backup."
        badge={
          <div className="flex items-center gap-2">
            <Select
              compact
              ariaLabel="Counter tax rate"
              value={String(taxRatePct)}
              options={[{ value: '0', label: 'Tax 0%' }, { value: '18', label: 'Sales Tax 18%' }, { value: '5', label: 'Tax 5%' }]}
              className="w-[138px]"
              onChange={(next) => setTaxRatePct(Number(next) || 0)}
            />
            <Badge color={simulateOffline ? 'amber' : 'emerald'}>
              {simulateOffline ? <WifiOff className="size-3.5" /> : <Wifi className="size-3.5" />}
              {simulateOffline ? 'Offline Mode' : 'Online'}
            </Badge>
          </div>
        }
        actions={
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => setSimulateOffline((v) => !v)}>
              <CloudOff className="size-4" />
              <span>{simulateOffline ? 'Go Online' : 'Offline Mode'}</span>
            </Button>
            {queue.length > 0 && (
              <Button size="sm" disabled={isBusy} onClick={() => void handleSyncQueue()}>
                <RefreshCw className="size-4" />
                <span>Sync Queue ({queue.length})</span>
              </Button>
            )}
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="space-y-3 lg:col-span-7">
          <Input placeholder="Scan barcode or search stocked items..." value={search} onChange={(e) => setSearch(e.target.value)} />
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {catalog.map((prod) => (
              <button
                key={prod.id}
                type="button"
                onClick={() => addToCart(prod)}
                className="flex cursor-pointer items-center justify-between rounded-xl border border-zinc-950/10 bg-white p-3.5 text-start hover:border-emerald-500/50 dark:border-white/10 dark:bg-zinc-900/60"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-zinc-950 dark:text-white">{prod.name}</p>
                  <p className="font-mono-num text-xs text-zinc-500">{prod.code} · {prod.stockOnHand} in stock</p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <span className="font-mono-num text-sm font-bold text-emerald-600 dark:text-emerald-400">
                    {formatCurrency(prod.salePrice, t.currencyPrefix)}
                  </span>
                  <Plus className="size-4 text-zinc-400" />
                </div>
              </button>
            ))}
          </div>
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
