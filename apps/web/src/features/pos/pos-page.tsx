import { useRef, useState } from 'react';
import { useLocale } from '../../app/locale-context';
import { useActiveBranch } from '../../app/use-active-branch';
import { useMediaQuery, WORKSTATION_MEDIA_QUERY } from '../../app/use-media-query';
import { useActiveBankAccounts } from '../accounting/accounts.queries';
import { useSessionQuery } from '../auth/auth.queries';
import type { KhataOverviewResponse } from '../khata/khata.types';
import type { SearchPartyHit } from '../masters/masters-search.api';
import { usePriceListOptions } from '../inventory/price-lists.queries';
import { isWalkInCustomerName } from '../sales/default-settlement';
import { useSmartSettings } from '../settings/smart-settings.queries';
import type { PosReceiptDto } from './pos.api';
import { PosCartPanel } from './pos-cart-panel';
import { loadPosCart, newSaleDraft, type PosCheckoutDraft } from './pos-cart-storage';
import { computePosCartTotals } from './pos-cart-totals';
import { PosCatalogPanel } from './pos-catalog-panel';
import { PosPageHeader } from './pos-header-badges';
import { PosHandheldView } from './pos-handheld-view';
import { PosQueueAttention } from './pos-queue-attention';
import { POS_WORKSTATION_GRID_CLS } from './pos-workstation-grid';
import { PosReceiptDialog, type PosReceiptMode } from './pos-receipt-dialog';
import { usePosCart } from './use-pos-cart';
import { usePosCheckout } from './use-pos-checkout';
import { usePosCustomerDraft } from './use-pos-customer-draft';
import { usePosCustomerPrices } from './use-pos-customer-prices';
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
  const priceListsQuery = usePriceListOptions();
  const { branches, postingBranchId } = useActiveBranch();
  const orgId = data.org.id;
  const userId = useSessionQuery().data?.user.id ?? '';
  const [restored] = useState(() => loadPosCart(orgId));
  const [draftState, setDraftState] = useState<PosCheckoutDraft>(restored.draft);
  const [overrideCreditLimit, setOverrideCreditLimit] = useState(false);
  const [lastReceipt, setLastReceipt] = useState<PosReceiptDto | null>(null);
  const [receiptMode, setReceiptMode] = useState<PosReceiptMode | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const tenderInputRef = useRef<HTMLInputElement | null>(null);
  const catalogNavRef = useRef<PosCatalogKeyboardHandle | null>(null);
  const offline = usePosOfflineSync(orgId, userId, setLastReceipt);
  const posCart = usePosCart(restored.cart, {
    isLocked: () => posCheckout.hasPendingRetry,
    onChange: () => setOverrideCreditLimit(false),
  });
  const { cart, cartQtyById } = posCart;
  const isWorkstation = useMediaQuery(WORKSTATION_MEDIA_QUERY);

  const isOffline = !offline.isOnline;
  const allowPosCreditSales = smartQuery.data?.preferences.allowPosCreditSales !== false;
  const { draft, isNamedCustomer, openBalance, creditLimit } = usePosCustomerDraft(draftState, data.today, allowPosCreditSales);
  const blockZeroCreditLimit = smartQuery.data?.preferences.zeroCreditLimitPolicy === 'block_credit';
  const bankAccounts = banksQuery.data?.accounts ?? [];
  const priceLists = priceListsQuery.data?.priceLists ?? [];
  const defaultPriceListId = priceLists.find((pl) => pl.isDefault)?.id;
  const activeBankCode = draft.bankAccountCode || bankAccounts[0]?.code || '';
  const { pricedCart, priceListName, priceListId, pricingState } = usePosCustomerPrices(
    orgId, draft.customerId, draft.priceListId, cart, isOffline, defaultPriceListId
  );
  const { subtotal: cartSubtotal, discount: cartDiscount, total: cartTotal, quote } = computePosCartTotals(
    pricedCart, draft.discountType, draft.discountValue, draft.taxRatePct, priceListId
  );
  const hasQueueAttention = offline.items.length > 0 || offline.legacyItems.length > 0;

  /* Phones would pop the on-screen keyboard */
  function focusSearch() {
    if (isWorkstation) {
      searchInputRef.current?.focus();
    }
  }

  function resetFields(nextDraft: (prev: PosCheckoutDraft) => PosCheckoutDraft) {
    posCart.reset();
    setOverrideCreditLimit(false);
    setDraftState(nextDraft);
    globalThis.requestAnimationFrame(focusSearch);
  }

  function showSaleReceipt(receipt: PosReceiptDto) {
    setLastReceipt(receipt);
    setReceiptMode('sale');
  }

  function closeReceipt() {
    setReceiptMode(null);
    /* Runs after Dialog's own focus restore */
    globalThis.requestAnimationFrame(focusSearch);
  }

  const posCheckout = usePosCheckout({
    orgId, userId, today: data.today, quote, pricingState,
    initialClientOfflineId: restored.clientOfflineId, initialSubmitted: restored.submitted,
    cart, cartTotal, draft, activeBankCode, postingBranchId, overrideCreditLimit, isNamedCustomer, isOffline,
    onEnqueueOffline: offline.enqueue, onReceipt: showSaleReceipt, onResetCart: () => resetFields(newSaleDraft),
  });

  function patchDraft(patch: Partial<PosCheckoutDraft>) {
    if (posCheckout.hasPendingRetry) {
      return;
    }

    setOverrideCreditLimit(false);
    setDraftState((prev) => ({ ...prev, ...patch }));
  }

  function handleClearCart() {
    if (cart.length === 0 || posCheckout.isBusy) {
      return;
    }

    posCheckout.clearSubmission();
    resetFields((prev) => ({ ...prev, discountValue: '', tendered: '', notes: '', priceListId: '', saleType: 'paid' }));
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
    onAdjustLastQty: posCart.adjustLastQty, onClearCart: handleClearCart, onToggleSaleType: handleToggleSaleType,
    onCheckout: () => !posCheckout.isBusy && void posCheckout.checkout(),
  });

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
      pricingState={pricingState} cart={pricedCart} cartSubtotal={cartSubtotal} cartDiscount={cartDiscount} cartTotal={cartTotal}
      draft={draft} activeBankCode={activeBankCode} bankAccounts={bankAccounts}
      priceLists={priceLists} activePriceListName={priceListName} allowPosCreditSales={allowPosCreditSales}
      isNamedCustomer={isNamedCustomer} isOffline={isOffline} openBalance={openBalance} creditLimit={creditLimit}
      blockZeroCreditLimit={blockZeroCreditLimit} overrideCreditLimit={overrideCreditLimit}
      hasPendingRetry={posCheckout.hasPendingRetry} pendingRetryIsCredit={posCheckout.pendingRetryIsCredit}
      isBusy={posCheckout.isBusy} tenderInputRef={tenderInputRef}
      onCustomerChange={handleCustomerChange} onPatchDraft={patchDraft} onOverrideCreditLimitChange={setOverrideCreditLimit}
      onChangeQty={posCart.changeQty} onRemoveItem={posCart.remove} onCartEmptied={focusSearch} onCheckout={() => void posCheckout.checkout()}
    />
  );

  return (
    <div className={isWorkstation ? 'flex min-h-0 flex-1 flex-col gap-3' : 'flex flex-col gap-3'}>
      <PosPageHeader
        showShortcuts={isWorkstation}
        taxRatePct={draft.taxRatePct} isOffline={isOffline} cartCount={cart.length} offlineCount={offline.items.length}
        isBusy={posCheckout.isBusy} isSyncing={offline.isSyncing} canReprint={Boolean(lastReceipt) && receiptMode === null}
        onReprint={() => setReceiptMode('reprint')}
        onTaxRateChange={(v) => patchDraft({ taxRatePct: v })} onClearCart={handleClearCart} onSync={() => void offline.sync()}
      />

      {hasQueueAttention && (
        <div className="max-h-32 shrink-0 overflow-y-auto">
          <PosQueueAttention
            items={offline.items} legacyItems={offline.legacyItems}
            onReview={offline.review} onDiscard={offline.remove} onAdoptLegacy={offline.adoptLegacy} onDiscardLegacy={offline.discardLegacy}
          />
        </div>
      )}

      {isWorkstation ? (
        <div className={POS_WORKSTATION_GRID_CLS}>
          <PosCatalogPanel
            cartQtyById={cartQtyById} currencyPrefix={currencyPrefix} searchInputRef={searchInputRef}
            catalogNavRef={catalogNavRef} saleEpoch={posCart.saleEpoch} onAdd={posCart.add} onAdjustLastQty={posCart.adjustLastQty}
          />
          {cartPanel}
        </div>
      ) : (
        <PosHandheldView
          cartQtyById={cartQtyById} currencyPrefix={currencyPrefix} searchInputRef={searchInputRef}
          catalogNavRef={catalogNavRef} saleEpoch={posCart.saleEpoch} isOffline={isOffline} cart={cartPanel} onAdd={posCart.add}
        />
      )}

      <PosReceiptDialog
        orgName={data.org.name} branches={branches} receipt={receiptMode ? lastReceipt : null} mode={receiptMode ?? 'sale'}
        onClose={closeReceipt}
      />
    </div>
  );
}
