import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { PosQuote } from '@tezaccount/shared';
import { ApiHttpError } from '../../app/http-client';
import { apiErrorMessage } from '../../app/api-error-message';
import { invalidateLedgerQueries } from '../../app/query-keys';
import { beginWorkflow } from '../../app/workflow-events';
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
  initialClientOfflineId: string | null;
  initialSubmitted: SubmittedPosSale | null;
  cart: PosCartLine[];
  cartTotal: number;
  quote: PosQuote;
  pricingState: 'loading' | 'unavailable' | 'ready';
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
    const pendingPayload = submittedRef.current?.payload;
    const finish = beginWorkflow({ workflow: 'pos_checkout', retry: Boolean(pendingPayload) });

    function blocked(message: string) {
      finish('blocked');
      toast.error(message);
    }

    if (params.cart.length === 0 && !submittedRef.current) {
      return blocked(t('page.toast.emptyCart'));
    }

    if (!pendingPayload) {
      if (params.pricingState !== 'ready') {
        return blocked(params.pricingState === 'loading' ? t('cart.checkingPrices') : t('cart.pricesUnavailable'));
      }

      if (isInvalidPosTender(params.draft.tendered)) {
        return blocked(t('cart.invalidAmountHint'));
      }

      if (params.draft.saleType === 'credit' && !params.isNamedCustomer) {
        return blocked(t('cart.creditCustomerRequired'));
      }

      if (params.draft.saleType === 'credit' && params.isOffline) {
        return blocked(t('page.toast.creditOfflineBlocked'));
      }

      if (params.draft.saleType === 'credit' && params.cartTotal > 0 && parsePosTendered(params.draft.tendered) >= params.cartTotal) {
        return blocked(t('cart.creditFullAmountHint'));
      }
    } else if (pendingPayload.saleType === 'credit' && params.isOffline) {
      return blocked(t('page.toast.creditOfflineBlocked'));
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
          params.overrideCreditLimit,
          params.quote,
          params.isOffline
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
        return blocked(t('page.toast.creditOfflineBlocked'));
      }

      if (!params.userId) {
        return blocked(t('page.toast.queueUnavailable'));
      }

      params.onEnqueueOffline({
        clientOfflineId,
        queuedAt: new Date().toISOString(),
        payload: sale.payload,
        summaryTotal: sale.summaryTotal,
        branchId: sale.branchId,
      });
      finish('queued');
      clearSubmission();
      params.onResetCart();
      toast.success(t('page.toast.queued'));

      return;
    }

    setIsBusy(true);

    try {
      const res = await postPosCheckout(sale.payload, sale.branchId, sale.summaryTotal);

      finish('success');
      params.onReceipt(res.receipt);
      clearSubmission();
      params.onResetCart();
      invalidateLedgerQueries(qc);
      void qc.invalidateQueries({ queryKey: ['customer-statement'] });
    } catch (error) {
      finish('failure');

      if (error instanceof ApiHttpError && error.status === 412) {
        void qc.invalidateQueries({ queryKey: ['pos-customer-prices'] });
      }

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
