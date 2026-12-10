import { useMemo, useState } from 'react';
import { CloudOff, RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useLocale } from '../../app/locale-context';
import { useActiveBranch } from '../../app/use-active-branch';
import { Button } from '../../components/ui/button';
import { SectionHeader } from '../../components/ui/section-header';
import { useActiveBankAccounts } from '../accounting/accounts.queries';
import { useSessionQuery } from '../auth/auth.queries';
import type { KhataOverviewResponse } from '../khata/khata.types';
import type { SearchPartyHit, SearchProductHit } from '../masters/masters-search.api';
import { isWalkInCustomerName } from '../sales/default-settlement';
import { useCustomerStatement } from '../sales/sales-register.queries';
import { useSmartSettings } from '../settings/smart-settings.queries';
import type { PosReceiptDto } from './pos.api';
import { PosCartPanel, type PosCartLine } from './pos-cart-panel';
import { loadPosCart, type PosCheckoutDraft } from './pos-cart-storage';
import { computePosCartTotals } from './pos-cart-totals';
import { PosCatalogPanel } from './pos-catalog-panel';
import { PosHeaderBadges, PosTaxSelect } from './pos-header-badges';
import { PosQueueAttention } from './pos-queue-attention';
import { PosReceiptPreview } from './pos-receipt-preview';
import { usePosCheckout } from './use-pos-checkout';
import { usePosOfflineSync } from './use-pos-offline-sync';

export interface PosPageProps {
  data: KhataOverviewResponse;
}

export function PosPage({ data }: PosPageProps) {
  const { currencyPrefix } = useLocale();
  const { t } = useTranslation('pos');
  const banksQuery = useActiveBankAccounts();
  const smartQuery = useSmartSettings();
  const { activeBranch, branches, postingBranchId } = useActiveBranch();
  const orgId = data.org.id;
  const userId = useSessionQuery().data?.user.id ?? '';
  const [restored] = useState(() => loadPosCart(orgId));
  const [cart, setCart] = useState<PosCartLine[]>(restored.cart);
  const [draftState, setDraftState] = useState<PosCheckoutDraft>(restored.draft);
  const [overrideCreditLimit, setOverrideCreditLimit] = useState(false);
  const [simulateOffline, setSimulateOffline] = useState(false);
  const [lastReceipt, setLastReceipt] = useState<PosReceiptDto | null>(null);
  const offline = usePosOfflineSync(orgId, userId, setLastReceipt);

  const isOffline = simulateOffline || !offline.isOnline;
  const stmtQuery = useCustomerStatement(draftState.customerId || null, data.today, data.today);
  const activeStatement = stmtQuery.data?.customer.id === draftState.customerId ? stmtQuery.data : undefined;
  const resolvedCustomerName = draftState.customerName || activeStatement?.customer.name || '';
  const isNamedCustomer = Boolean(draftState.customerId) && Boolean(resolvedCustomerName) && !isWalkInCustomerName(resolvedCustomerName);
  const allowPosCreditSales = smartQuery.data?.preferences.allowPosCreditSales !== false;
  const effectiveSaleType: 'paid' | 'credit' = allowPosCreditSales ? draftState.saleType : 'paid';
  const draft = useMemo<PosCheckoutDraft>(
    () => (
      draftState.saleType === effectiveSaleType && draftState.customerName === resolvedCustomerName
        ? draftState
        : { ...draftState, customerName: resolvedCustomerName, saleType: effectiveSaleType }
    ),
    [draftState, effectiveSaleType, resolvedCustomerName]
  );

  const openBalance = activeStatement?.closingBalance;
  const creditLimit = activeStatement?.customer.creditLimit ?? draft.customerCreditLimit;
  const blockZeroCreditLimit = smartQuery.data?.preferences.zeroCreditLimitPolicy === 'block_credit';
  const bankAccounts = banksQuery.data?.accounts ?? [];
  const activeBankCode = draft.bankAccountCode || bankAccounts[0]?.code || '';
  const cartQtyById = useMemo(() => new Map(cart.map((item) => [item.productId, item.qty])), [cart]);
  const { subtotal: cartSubtotal, discount: cartDiscount, total: cartTotal } = computePosCartTotals(
    cart, draft.discountType, draft.discountValue, draft.taxRatePct
  );

  function resetFields() {
    setCart([]);
    setOverrideCreditLimit(false);
    setDraftState((prev) => ({ ...prev, discountValue: '', tendered: '', saleType: 'paid' }));
  }

  const posCheckout = usePosCheckout({
    orgId, userId, today: data.today, currencyPrefix,
    initialClientOfflineId: restored.clientOfflineId, initialSubmitted: restored.submitted,
    cart, cartTotal, draft, activeBankCode, postingBranchId, overrideCreditLimit, isNamedCustomer, isOffline,
    onEnqueueOffline: offline.enqueue, onReceipt: setLastReceipt, onResetCart: resetFields,
  });

  function patchDraft(patch: Partial<PosCheckoutDraft>) {
    if (posCheckout.hasPendingRetry) {
      return;
    }

    setOverrideCreditLimit(false);
    setDraftState((prev) => ({ ...prev, ...patch }));
  }

  function addToCart(prod: SearchProductHit) {
    if (posCheckout.hasPendingRetry) {
      return;
    }

    setOverrideCreditLimit(false);
    setCart((prev) => {
      const idx = prev.findIndex((i) => i.productId === prod.id);

      return idx >= 0
        ? prev.map((item, i) => (i === idx ? { ...item, qty: item.qty + 1 } : item))
        : [...prev, { productId: prod.id, name: prod.name, unitPrice: prod.salePrice, qty: 1 }];
    });
  }

  function changeQty(productId: string, delta: number) {
    setOverrideCreditLimit(false);
    setCart((prev) => prev.map((i) => (i.productId === productId ? { ...i, qty: i.qty + delta } : i)).filter((i) => i.qty > 0));
  }

  function removeItem(productId: string) {
    setOverrideCreditLimit(false);
    setCart((prev) => prev.filter((item) => item.productId !== productId));
  }

  function handleCustomerChange(val: string, hit?: SearchPartyHit) {
    const nextName = hit?.businessName ?? '';
    const nextIsNamed = Boolean(val) && Boolean(nextName) && !isWalkInCustomerName(nextName);

    patchDraft({
      customerId: val, customerName: nextName, customerCreditLimit: hit?.creditLimit ?? 0,
      saleType: nextIsNamed ? draftState.saleType : 'paid',
      tendered: nextIsNamed && draftState.saleType === 'credit' ? draftState.tendered : '',
    });
  }

  function handleToggleOffline() {
    setOverrideCreditLimit(false);
    setSimulateOffline((v) => !v);
  }

  function handleClearCart() {
    posCheckout.clearSubmission();
    resetFields();
  }

  return (
    <div className="space-y-6">
      <SectionHeader
        title={t('page.title')}
        subtitle={t('page.subtitle')}
        badge={<PosHeaderBadges simulateOffline={simulateOffline} branch={activeBranch} />}
        actions={
          <div className="flex flex-wrap gap-2">
            <PosTaxSelect taxRatePct={draft.taxRatePct} onTaxRateChange={(v) => patchDraft({ taxRatePct: v })} />
            <Button size="sm" variant="outline" onClick={handleToggleOffline}>
              <CloudOff className="size-4" />
              <span>{simulateOffline ? t('page.goOnline') : t('page.offlineMode')}</span>
            </Button>
            {cart.length > 0 && (
              <Button size="sm" variant="outline" disabled={posCheckout.isBusy} onClick={handleClearCart}>
                <span>{t('page.clearCart')}</span>
              </Button>
            )}
            {offline.items.length > 0 && (
              <Button size="sm" disabled={posCheckout.isBusy || offline.isSyncing} onClick={() => void offline.sync()}>
                <RefreshCw className="size-4" />
                <span>{t('page.syncQueue', { count: offline.items.length })}</span>
              </Button>
            )}
          </div>
        }
      />

      <PosQueueAttention items={offline.items} legacyItems={offline.legacyItems} onDiscard={offline.remove} onAdoptLegacy={offline.adoptLegacy} onDiscardLegacy={offline.discardLegacy} />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <PosCatalogPanel cartQtyById={cartQtyById} currencyPrefix={currencyPrefix} onAdd={addToCart} />
        <div className="space-y-4 lg:col-span-5">
          <PosCartPanel
            cart={cart} cartSubtotal={cartSubtotal} cartDiscount={cartDiscount} cartTotal={cartTotal}
            draft={draft} activeBankCode={activeBankCode} bankAccounts={bankAccounts}
            allowPosCreditSales={allowPosCreditSales} isNamedCustomer={isNamedCustomer} isOffline={isOffline}
            openBalance={openBalance} creditLimit={creditLimit} blockZeroCreditLimit={blockZeroCreditLimit} overrideCreditLimit={overrideCreditLimit}
            simulateOffline={simulateOffline}
            hasPendingRetry={posCheckout.hasPendingRetry}
            pendingRetryIsCredit={posCheckout.pendingRetryIsCredit}
            isBusy={posCheckout.isBusy}
            onCustomerChange={handleCustomerChange} onPatchDraft={patchDraft}
            onOverrideCreditLimitChange={setOverrideCreditLimit}
            onChangeQty={changeQty} onRemoveItem={removeItem} onCheckout={() => void posCheckout.checkout()}
          />
          {lastReceipt && <PosReceiptPreview orgName={data.org.name} branch={branches.find((b) => b.id === lastReceipt.branchId) ?? null} receipt={lastReceipt} />}
        </div>
      </div>
    </div>
  );
}
