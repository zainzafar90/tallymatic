import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { invalidateLedgerQueries, queryKeys } from '../../app/query-keys';
import {
  fetchKhataOverview,
  fetchPartyTimeline,
  type KhataOverviewParams,
  postCombinedInvoice,
  postWarrantyClaim,
} from './khata.api';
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

export function usePartyTimeline(customerId: string | undefined) {
  return useQuery({
    queryKey: [...queryKeys.khata, 'timeline', customerId ?? ''],
    queryFn: ({ signal }) => fetchPartyTimeline(customerId ?? '', signal),
    enabled: Boolean(customerId),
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
    onError: (err: Error) => onErrorMessage(apiErrorMessage(err)),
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
