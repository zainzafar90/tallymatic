import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { useLocale } from '../../app/locale-context';
import { useActiveBranch } from '../../app/use-active-branch';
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
import { PosPageHeader } from './pos-header-badges';
import { PosMobileCartBar } from './pos-mobile-cart-bar';
import { PosQueueAttention } from './pos-queue-attention';
import { usePosCheckout } from './use-pos-checkout';
import { usePosOfflineSync } from './use-pos-offline-sync';
import { usePosShortcuts, type PosCatalogKeyboardHandle } from './use-pos-shortcuts';

export interface PosPageProps {
  data: KhataOverviewResponse;
}

const POS_CUSTOMER_INPUT_ID = 'pos-customer-input';

export function PosPage({ data }: PosPageProps) {
  const { t } = useTranslation('pos');
  const { currencyPrefix } = useLocale();
  const banksQuery = useActiveBankAccounts();
  const smartQuery = useSmartSettings();
  const { branches, postingBranchId } = useActiveBranch();
  const orgId = data.org.id;
  const userId = useSessionQuery().data?.user.id ?? '';
  const [restored] = useState(() => loadPosCart(orgId));
  const [cart, setCart] = useState<PosCartLine[]>(restored.cart);
  const [draftState, setDraftState] = useState<PosCheckoutDraft>(restored.draft);
  const [overrideCreditLimit, setOverrideCreditLimit] = useState(false);
  const [lastReceipt, setLastReceipt] = useState<PosReceiptDto | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const discountInputRef = useRef<HTMLInputElement | null>(null);
  const tenderInputRef = useRef<HTMLInputElement | null>(null);
  const catalogNavRef = useRef<PosCatalogKeyboardHandle | null>(null);
  const lastAddedIdRef = useRef<string | null>(null);
  const offline = usePosOfflineSync(orgId, userId, setLastReceipt);

  const isOffline = !offline.isOnline;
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
  const hasQueueAttention = offline.items.length > 0 || offline.legacyItems.length > 0;
  const receiptBranch = lastReceipt ? (branches.find((b) => b.id === lastReceipt.branchId) ?? null) : null;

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

  function handleClearCart() {
    if (cart.length === 0 || posCheckout.isBusy) {
      return;
    }

    posCheckout.clearSubmission();
    resetFields();
  }

  function handleToggleSaleType() {
    if (!allowPosCreditSales || posCheckout.hasPendingRetry) {
      return;
    }

    const nextIsCredit = effectiveSaleType !== 'credit';

    patchDraft(nextIsCredit ? { saleType: 'credit', tendered: '' } : { saleType: 'paid' });

    if (nextIsCredit && !isNamedCustomer) {
      globalThis.requestAnimationFrame(() => document.getElementById(POS_CUSTOMER_INPUT_ID)?.focus());
    }
  }

  usePosShortcuts({
    searchInputRef, tenderInputRef, discountInputRef, catalogNavRef, customerInputId: POS_CUSTOMER_INPUT_ID,
    onFocusDiscountMissing: () => toast.info(t('shortcuts.addItemFirst')),
    onAdjustLastQty: adjustLastQty, onClearCart: handleClearCart, onToggleSaleType: handleToggleSaleType,
    onCheckout: () => !posCheckout.isBusy && void posCheckout.checkout(),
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

  return (
    <div className="flex flex-col gap-3 max-lg:pb-16 lg:min-h-0 lg:flex-1">
      <PosPageHeader
        taxRatePct={draft.taxRatePct} isOffline={isOffline} cartCount={cart.length} offlineCount={offline.items.length}
        isBusy={posCheckout.isBusy} isSyncing={offline.isSyncing}
        onTaxRateChange={(v) => patchDraft({ taxRatePct: v })} onClearCart={handleClearCart} onSync={() => void offline.sync()}
      />

      {hasQueueAttention && (
        <div className="max-h-32 shrink-0 overflow-y-auto">
          <PosQueueAttention
            items={offline.items} legacyItems={offline.legacyItems}
            onDiscard={offline.remove} onAdoptLegacy={offline.adoptLegacy} onDiscardLegacy={offline.discardLegacy}
          />
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 lg:min-h-0 lg:flex-1 lg:grid-cols-[minmax(0,1fr)_24rem] lg:grid-rows-[minmax(0,1fr)] xl:grid-cols-[minmax(0,1fr)_26rem] min-[1400px]:grid-cols-[minmax(0,1fr)_28rem] 2xl:grid-cols-[minmax(0,1fr)_30rem]">
        <PosCatalogPanel
          cartQtyById={cartQtyById} currencyPrefix={currencyPrefix} searchInputRef={searchInputRef}
          catalogNavRef={catalogNavRef} onAdd={addToCart} onAdjustLastQty={adjustLastQty}
        />
        <PosCartPanel
          orgName={data.org.name} cart={cart} cartSubtotal={cartSubtotal} cartDiscount={cartDiscount} cartTotal={cartTotal}
          draft={draft} activeBankCode={activeBankCode} bankAccounts={bankAccounts} allowPosCreditSales={allowPosCreditSales}
          isNamedCustomer={isNamedCustomer} isOffline={isOffline} openBalance={openBalance} creditLimit={creditLimit}
          blockZeroCreditLimit={blockZeroCreditLimit} overrideCreditLimit={overrideCreditLimit}
          hasPendingRetry={posCheckout.hasPendingRetry} pendingRetryIsCredit={posCheckout.pendingRetryIsCredit}
          isBusy={posCheckout.isBusy} lastReceipt={lastReceipt} receiptBranch={receiptBranch}
          discountInputRef={discountInputRef} tenderInputRef={tenderInputRef}
          onCustomerChange={handleCustomerChange} onPatchDraft={patchDraft} onOverrideCreditLimitChange={setOverrideCreditLimit}
          onChangeQty={changeQty} onRemoveItem={removeItem} onCheckout={() => void posCheckout.checkout()}
        />
      </div>

      <PosMobileCartBar cartCount={cart.length} cartTotal={cartTotal} currencyPrefix={currencyPrefix} />
    </div>
  );
}
