import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { apiErrorMessage } from '../../app/api-error-message';
import { formatDisplayCurrency } from '../../app/format-currency';
import { invalidateLedgerQueries } from '../../app/query-keys';
import { postPosCheckout, type PosReceiptDto } from './pos.api';
import type { PosCartLine } from './pos-cart-panel';
import { reuseOrCreateClientOfflineId, savePosCart, type PosCheckoutDraft, type SubmittedPosSale } from './pos-cart-storage';
import {
  buildPosCheckoutPayload,
  freezeSubmittedSale,
  isDefinitivePosClientError,
  isInvalidPosTender,
  parsePosTendered,
} from './pos-checkout-payload';
import type { QueuedPosOrder } from './pos-offline-queue';

export interface UsePosCheckoutParams {
  orgId: string;
  userId: string;
  today: string;
  currencyPrefix: string;
  initialClientOfflineId: string | null;
  initialSubmitted: SubmittedPosSale | null;
  cart: PosCartLine[];
  cartTotal: number;
  draft: PosCheckoutDraft;
  activeBankCode: string;
  postingBranchId: string | null;
  overrideCreditLimit: boolean;
  isNamedCustomer: boolean;
  isOffline: boolean;
  onEnqueueOffline: (order: QueuedPosOrder) => void;
  onReceipt: (receipt: PosReceiptDto) => void;
  onResetCart: () => void;
}

export function usePosCheckout(params: UsePosCheckoutParams) {
  const { t } = useTranslation('pos');
  const qc = useQueryClient();
  const clientOfflineIdRef = useRef<string | null>(params.initialClientOfflineId);
  const submittedRef = useRef<SubmittedPosSale | null>(params.initialSubmitted);
  const [hasPendingRetry, setHasPendingRetry] = useState(() => Boolean(params.initialSubmitted));
  const [pendingRetryIsCredit, setPendingRetryIsCredit] = useState(() => params.initialSubmitted?.payload.saleType === 'credit');
  const [isBusy, setIsBusy] = useState(false);

  function showSuccessToast(receipt: PosReceiptDto) {
    const balanceDue = receipt.balanceDue ?? 0;

    if (balanceDue > 0 && receipt.receiptVoucherNo) {
      toast.success(t('page.toast.partialCredit', {
        invoiceNumber: receipt.invoiceNumber,
        paid: formatDisplayCurrency(receipt.paid ?? 0, params.currencyPrefix),
        balance: formatDisplayCurrency(balanceDue, params.currencyPrefix),
      }));

      return;
    }

    if (balanceDue > 0) {
      toast.success(t('page.toast.creditPosted', { invoiceNumber: receipt.invoiceNumber, customerName: receipt.customerName }));

      return;
    }

    toast.success(t('page.toast.settled', { invoiceNumber: receipt.invoiceNumber, receiptNo: receipt.receiptVoucherNo ?? '' }));
  }

  useEffect(() => {
    savePosCart(params.orgId, {
      cart: params.cart,
      clientOfflineId: clientOfflineIdRef.current,
      draft: params.draft,
      submitted: submittedRef.current,
    });
  }, [params.orgId, params.cart, params.draft]);

  function clearSubmission() {
    clientOfflineIdRef.current = null;
    submittedRef.current = null;
    setHasPendingRetry(false);
    setPendingRetryIsCredit(false);
  }

  async function checkout() {
    if (params.cart.length === 0 && !submittedRef.current) {
      toast.error(t('page.toast.emptyCart'));

      return;
    }

    const pendingPayload = submittedRef.current?.payload;

    if (!pendingPayload) {
      if (isInvalidPosTender(params.draft.tendered)) {
        toast.error(t('cart.invalidAmountHint'));

        return;
      }

      if (params.draft.saleType === 'credit' && !params.isNamedCustomer) {
        toast.error(t('cart.creditCustomerRequired'));

        return;
      }

      if (params.draft.saleType === 'credit' && params.isOffline) {
        toast.error(t('page.toast.creditOfflineBlocked'));

        return;
      }

      if (params.draft.saleType === 'credit' && params.cartTotal > 0 && parsePosTendered(params.draft.tendered) >= params.cartTotal) {
        toast.error(t('cart.creditFullAmountHint'));

        return;
      }
    } else if (pendingPayload.saleType === 'credit' && params.isOffline) {
      toast.error(t('page.toast.creditOfflineBlocked'));

      return;
    }

    const clientOfflineId = reuseOrCreateClientOfflineId(clientOfflineIdRef.current);
    const sale: SubmittedPosSale = freezeSubmittedSale(
      submittedRef.current,
      () => ({
        payload: buildPosCheckoutPayload(
          { ...params.draft, bankAccountCode: params.activeBankCode },
          params.cart,
          params.today,
          clientOfflineId,
          params.overrideCreditLimit
        ),
        summaryTotal: params.cartTotal,
      }),
      params.postingBranchId
    );

    clientOfflineIdRef.current = clientOfflineId;
    submittedRef.current = sale;
    setHasPendingRetry(true);
    setPendingRetryIsCredit(sale.payload.saleType === 'credit');
    savePosCart(params.orgId, { cart: params.cart, clientOfflineId, draft: params.draft, submitted: sale });

    if (params.isOffline) {
      if (sale.payload.saleType === 'credit') {
        toast.error(t('page.toast.creditOfflineBlocked'));

        return;
      }

      if (!params.userId) {
        toast.error(t('page.toast.queueUnavailable'));

        return;
      }

      params.onEnqueueOffline({
        clientOfflineId,
        queuedAt: new Date().toISOString(),
        payload: sale.payload,
        summaryTotal: sale.summaryTotal,
        branchId: sale.branchId,
      });
      clearSubmission();
      params.onResetCart();
      toast.success(t('page.toast.queued'));

      return;
    }

    setIsBusy(true);

    try {
      const res = await postPosCheckout(sale.payload, sale.branchId);

      params.onReceipt(res.receipt);
      clearSubmission();
      params.onResetCart();
      invalidateLedgerQueries(qc);
      void qc.invalidateQueries({ queryKey: ['customer-statement'] });
      showSuccessToast(res.receipt);
    } catch (error) {
      if (isDefinitivePosClientError(error)) {
        submittedRef.current = null;
        setHasPendingRetry(false);
        setPendingRetryIsCredit(false);
        savePosCart(params.orgId, { cart: params.cart, clientOfflineId: clientOfflineIdRef.current, draft: params.draft, submitted: null });
      }

      toast.error(apiErrorMessage(error));
    } finally {
      setIsBusy(false);
    }
  }

  return { isBusy, hasPendingRetry, pendingRetryIsCredit, checkout, clearSubmission };
}
