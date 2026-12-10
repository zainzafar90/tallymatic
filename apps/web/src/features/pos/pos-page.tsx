import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocale } from '../../app/locale-context';
import { useActiveBranch } from '../../app/use-active-branch';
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
import { PosHeaderActions, PosHeaderBadges } from './pos-header-badges';
import { PosQueueAttention } from './pos-queue-attention';
import { PosReceiptPreview } from './pos-receipt-preview';
import { usePosCheckout } from './use-pos-checkout';
import { usePosOfflineSync } from './use-pos-offline-sync';
import { usePosShortcuts } from './use-pos-shortcuts';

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
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const discountInputRef = useRef<HTMLInputElement | null>(null);
  const tenderInputRef = useRef<HTMLInputElement | null>(null);
  const lastAddedIdRef = useRef<string | null>(null);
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
    lastAddedIdRef.current = null;
    setOverrideCreditLimit(false);
    setDraftState((prev) => ({ ...prev, discountValue: '', tendered: '', saleType: 'paid' }));
    globalThis.requestAnimationFrame(() => searchInputRef.current?.focus());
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

  function addToCart(prod: SearchProductHit, qty = 1) {
    if (posCheckout.hasPendingRetry) {
      return;
    }

    const step = Math.max(1, Math.floor(qty));

    lastAddedIdRef.current = prod.id;
    setOverrideCreditLimit(false);
    setCart((prev) => {
      const idx = prev.findIndex((i) => i.productId === prod.id);

      return idx >= 0
        ? prev.map((item, i) => (i === idx ? { ...item, qty: item.qty + step } : item))
        : [...prev, { productId: prod.id, name: prod.name, unitPrice: prod.salePrice, qty: step }];
    });
  }

  function changeQty(productId: string, delta: number) {
    lastAddedIdRef.current = productId;
    setOverrideCreditLimit(false);
    setCart((prev) => prev.map((i) => (i.productId === productId ? { ...i, qty: i.qty + delta } : i)).filter((i) => i.qty > 0));
  }

  function adjustLastQty(delta: number) {
    const targetId = lastAddedIdRef.current ?? cart[cart.length - 1]?.productId;

    if (targetId && !posCheckout.hasPendingRetry) {
      changeQty(targetId, delta);
    }
  }

  usePosShortcuts({
    searchInputRef, tenderInputRef, discountInputRef,
    onToggleSaleType: () => {
      if (allowPosCreditSales && !posCheckout.hasPendingRetry) {
        patchDraft(effectiveSaleType === 'credit' ? { saleType: 'paid' } : { saleType: 'credit', tendered: '' });
      }
    },
    onCheckout: () => {
      if (!posCheckout.isBusy) {
        void posCheckout.checkout();
      }
    },
  });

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
          <PosHeaderActions
            taxRatePct={draft.taxRatePct}
            simulateOffline={simulateOffline}
            cartCount={cart.length}
            offlineCount={offline.items.length}
            isBusy={posCheckout.isBusy}
            isSyncing={offline.isSyncing}
            onTaxRateChange={(v) => patchDraft({ taxRatePct: v })}
            onToggleOffline={handleToggleOffline}
            onClearCart={handleClearCart}
            onSync={() => void offline.sync()}
          />
        }
      />

      <PosQueueAttention items={offline.items} legacyItems={offline.legacyItems} onDiscard={offline.remove} onAdoptLegacy={offline.adoptLegacy} onDiscardLegacy={offline.discardLegacy} />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <PosCatalogPanel cartQtyById={cartQtyById} currencyPrefix={currencyPrefix} searchInputRef={searchInputRef} onAdd={addToCart} onAdjustLastQty={adjustLastQty} />
        <div className="space-y-4 lg:col-span-5">
          <PosCartPanel
            cart={cart} cartSubtotal={cartSubtotal} cartDiscount={cartDiscount} cartTotal={cartTotal}
            draft={draft} activeBankCode={activeBankCode} bankAccounts={bankAccounts}
            allowPosCreditSales={allowPosCreditSales} isNamedCustomer={isNamedCustomer} isOffline={isOffline}
            openBalance={openBalance} creditLimit={creditLimit} blockZeroCreditLimit={blockZeroCreditLimit} overrideCreditLimit={overrideCreditLimit}
            simulateOffline={simulateOffline} hasPendingRetry={posCheckout.hasPendingRetry} pendingRetryIsCredit={posCheckout.pendingRetryIsCredit} isBusy={posCheckout.isBusy}
            discountInputRef={discountInputRef} tenderInputRef={tenderInputRef}
            onCustomerChange={handleCustomerChange} onPatchDraft={patchDraft} onOverrideCreditLimitChange={setOverrideCreditLimit}
            onChangeQty={changeQty} onRemoveItem={removeItem} onCheckout={() => void posCheckout.checkout()}
          />
          {lastReceipt && <PosReceiptPreview orgName={data.org.name} branch={branches.find((b) => b.id === lastReceipt.branchId) ?? null} receipt={lastReceipt} />}
        </div>
      </div>
    </div>
  );
}
