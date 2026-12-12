import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { invalidateLedgerQueries, queryKeys } from '../../app/query-keys';
import { refreshInvoicePreviewOnConflict } from '../sales/sales-preview.api';
import { postCombinedInvoice, postWarrantyClaim } from './khata.api';
import {
  fetchKhataCustomerDetail,
  fetchKhataOverview,
  fetchPartyTimeline,
  type KhataOverviewParams,
  type PartyTimelineParams,
} from './khata-read.api';
import { apiErrorMessage } from '../../app/api-error-message';

export function useKhataOverview(enabled = true, params?: KhataOverviewParams) {
  return useQuery({
    queryKey: params
      ? [...queryKeys.khata, params.limit ?? 0, params.offset ?? 0, params.q ?? '', params.slim ? 1 : 0, params.customerId ?? '', params.showZero ? 1 : 0]
      : queryKeys.khata,
    queryFn: ({ signal }) => fetchKhataOverview(params, signal),
    enabled,
    placeholderData: params?.customerId ? undefined : (prev) => prev,
  });
}

export function useKhataCustomerDetail(customerId: string | undefined) {
  return useQuery({
    queryKey: [...queryKeys.khata, 'customer', customerId ?? ''],
    queryFn: ({ signal }) => fetchKhataCustomerDetail(customerId ?? '', signal),
    enabled: Boolean(customerId),
  });
}

export function usePartyTimeline(customerId: string | undefined, params?: PartyTimelineParams) {
  return useQuery({
    queryKey: [
      ...queryKeys.khata,
      'timeline',
      customerId ?? '',
      params?.fromDate ?? '',
      params?.toDate ?? '',
      params?.limit ?? 0,
    ],
    queryFn: ({ signal }) => fetchPartyTimeline(customerId ?? '', params, signal),
    enabled: Boolean(customerId),
    placeholderData: keepPreviousData,
  });
}

interface MutationCallbacks {
  onSuccessMessage: (message: string) => void;
  onErrorMessage: (message: string) => void;
}

export function useKhataMutations({ onSuccessMessage, onErrorMessage }: MutationCallbacks) {
  const queryClient = useQueryClient();
  const { t } = useTranslation('ledger');

  const saleMutation = useMutation({
    mutationFn: postCombinedInvoice,
    onSuccess: (res) => {
      onSuccessMessage(t('toast.invoicePosted', { invoiceNumber: res.invoiceNumber }));
      invalidateLedgerQueries(queryClient);
    },
    onError: (err: Error) => {
      onErrorMessage(apiErrorMessage(err));

      return refreshInvoicePreviewOnConflict(queryClient, err);
    },
  });

  const claimMutation = useMutation({
    mutationFn: postWarrantyClaim,
    onSuccess: (res) => {
      onSuccessMessage(t('toast.claimLogged', { claimNumber: res.claimNumber }));
      invalidateLedgerQueries(queryClient);
    },
    onError: (err: Error) => onErrorMessage(apiErrorMessage(err)),
  });

  return { saleMutation, claimMutation };
}
