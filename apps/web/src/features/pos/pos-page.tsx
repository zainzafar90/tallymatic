import { useMemo, useRef, useState } from 'react';
import { useLocale } from '../../app/locale-context';
import { useActiveBranch } from '../../app/use-active-branch';
import { useMediaQuery, WORKSTATION_MEDIA_QUERY } from '../../app/use-media-query';
import { useActiveBankAccounts } from '../accounting/accounts.queries';
import { useSessionQuery } from '../auth/auth.queries';
import type { KhataOverviewResponse } from '../khata/khata.types';
import type { SearchPartyHit, SearchProductHit } from '../masters/masters-search.api';
import { isWalkInCustomerName } from '../sales/default-settlement';
import { useSmartSettings } from '../settings/smart-settings.queries';
import type { PosReceiptDto } from './pos.api';
import { addCartLine, changeCartLineQty, removeCartLine } from './pos-cart-lines';
import { PosCartPanel, type PosCartLine } from './pos-cart-panel';
import { loadPosCart, newSaleDraft, type PosCheckoutDraft } from './pos-cart-storage';
import { computePosCartTotals } from './pos-cart-totals';
import { PosCatalogPanel } from './pos-catalog-panel';
import { PosPageHeader } from './pos-header-badges';
import { PosHandheldView } from './pos-handheld-view';
import { PosQueueAttention } from './pos-queue-attention';
import { PosReceiptDialog } from './pos-receipt-dialog';
import { usePosCheckout } from './use-pos-checkout';
import { usePosCustomerDraft } from './use-pos-customer-draft';
import { usePosOfflineSync } from './use-pos-offline-sync';
import { usePosShortcuts, type PosCatalogKeyboardHandle } from './use-pos-shortcuts';

export interface PosPageProps {
  data: KhataOverviewResponse;
}

const POS_CUSTOMER_INPUT_ID = 'pos-customer-input';

export function PosPage({ data }: PosPageProps) {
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
  const tenderInputRef = useRef<HTMLInputElement | null>(null);
  const catalogNavRef = useRef<PosCatalogKeyboardHandle | null>(null);
  const lastAddedIdRef = useRef<string | null>(null);
  const offline = usePosOfflineSync(orgId, userId);
  const isWorkstation = useMediaQuery(WORKSTATION_MEDIA_QUERY);

  const isOffline = !offline.isOnline;
  const allowPosCreditSales = smartQuery.data?.preferences.allowPosCreditSales !== false;
  const { draft, isNamedCustomer, openBalance, creditLimit } = usePosCustomerDraft(draftState, data.today, allowPosCreditSales);
  const blockZeroCreditLimit = smartQuery.data?.preferences.zeroCreditLimitPolicy === 'block_credit';
  const bankAccounts = banksQuery.data?.accounts ?? [];
  const activeBankCode = draft.bankAccountCode || bankAccounts[0]?.code || '';
  const cartQtyById = useMemo(() => new Map(cart.map((item) => [item.productId, item.qty])), [cart]);
  const { subtotal: cartSubtotal, discount: cartDiscount, total: cartTotal } = computePosCartTotals(
    cart, draft.discountType, draft.discountValue, draft.taxRatePct
  );
  const hasQueueAttention = offline.items.length > 0 || offline.legacyItems.length > 0;

  /* Phones would pop the on-screen keyboard */
  function focusSearch() {
    if (isWorkstation) {
      searchInputRef.current?.focus();
    }
  }

  function resetFields() {
    setCart([]);
    lastAddedIdRef.current = null;
    setOverrideCreditLimit(false);
    setDraftState((prev) => ({ ...prev, discountValue: '', tendered: '', saleType: 'paid' }));
    globalThis.requestAnimationFrame(focusSearch);
  }

  function startNewSale() {
    setLastReceipt(null);
    setDraftState(newSaleDraft);
    /* Runs after Dialog's own focus restore */
    globalThis.requestAnimationFrame(focusSearch);
  }

  const posCheckout = usePosCheckout({
    orgId, userId, today: data.today,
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

    lastAddedIdRef.current = prod.id;
    setOverrideCreditLimit(false);
    setCart((prev) => addCartLine(prev, prod, qty));
  }

  function changeQty(productId: string, delta: number) {
    lastAddedIdRef.current = productId;
    setOverrideCreditLimit(false);
    setCart((prev) => changeCartLineQty(prev, productId, delta));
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

    const nextIsCredit = draft.saleType !== 'credit';

    patchDraft(nextIsCredit ? { saleType: 'credit', tendered: '' } : { saleType: 'paid' });

    if (nextIsCredit && !isNamedCustomer) {
      globalThis.requestAnimationFrame(() => document.getElementById(POS_CUSTOMER_INPUT_ID)?.focus());
    }
  }

  usePosShortcuts({
    searchInputRef, tenderInputRef, catalogNavRef, customerInputId: POS_CUSTOMER_INPUT_ID,
    onAdjustLastQty: adjustLastQty, onClearCart: handleClearCart, onToggleSaleType: handleToggleSaleType,
    onCheckout: () => !posCheckout.isBusy && void posCheckout.checkout(),
  });

  function removeItem(productId: string) {
    setOverrideCreditLimit(false);
    setCart((prev) => removeCartLine(prev, productId));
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

  const cartPanel = (
    <PosCartPanel
      layout={isWorkstation ? 'workstation' : 'handheld'}
      cart={cart} cartSubtotal={cartSubtotal} cartDiscount={cartDiscount} cartTotal={cartTotal}
      draft={draft} activeBankCode={activeBankCode} bankAccounts={bankAccounts} allowPosCreditSales={allowPosCreditSales}
      isNamedCustomer={isNamedCustomer} isOffline={isOffline} openBalance={openBalance} creditLimit={creditLimit}
      blockZeroCreditLimit={blockZeroCreditLimit} overrideCreditLimit={overrideCreditLimit}
      hasPendingRetry={posCheckout.hasPendingRetry} pendingRetryIsCredit={posCheckout.pendingRetryIsCredit}
      isBusy={posCheckout.isBusy} tenderInputRef={tenderInputRef}
      onCustomerChange={handleCustomerChange} onPatchDraft={patchDraft} onOverrideCreditLimitChange={setOverrideCreditLimit}
      onChangeQty={changeQty} onRemoveItem={removeItem} onCartEmptied={focusSearch} onCheckout={() => void posCheckout.checkout()}
    />
  );

  return (
    <div className={isWorkstation ? 'flex min-h-0 flex-1 flex-col gap-3' : 'flex flex-col gap-3'}>
      <PosPageHeader
        showShortcuts={isWorkstation}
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

      {isWorkstation ? (
        <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_24rem] grid-rows-[minmax(0,1fr)] gap-4 xl:grid-cols-[minmax(0,1fr)_26rem] min-[1400px]:grid-cols-[minmax(0,1fr)_28rem] 2xl:grid-cols-[minmax(0,1fr)_30rem]">
          <PosCatalogPanel
            cartQtyById={cartQtyById} currencyPrefix={currencyPrefix} searchInputRef={searchInputRef}
            catalogNavRef={catalogNavRef} onAdd={addToCart} onAdjustLastQty={adjustLastQty}
          />
          {cartPanel}
        </div>
      ) : (
        <PosHandheldView
          cartQtyById={cartQtyById} currencyPrefix={currencyPrefix} searchInputRef={searchInputRef}
          catalogNavRef={catalogNavRef} cart={cartPanel} onAdd={addToCart}
        />
      )}

      <PosReceiptDialog orgName={data.org.name} branches={branches} receipt={lastReceipt} onNewSale={startNewSale} />
    </div>
  );
}
