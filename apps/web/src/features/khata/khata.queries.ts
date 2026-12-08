import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { invalidateLedgerQueries, queryKeys } from '../../app/query-keys';
import {
  fetchKhataOverview,
  type KhataOverviewParams,
  postCombinedInvoice,
  postTranchePayment,
  postWarrantyClaim,
} from './khata.api';
import { apiErrorMessage } from '../../app/api-error-message';

export function useKhataOverview(enabled = true, params?: KhataOverviewParams) {
  return useQuery({
    queryKey: params
      ? [...queryKeys.khata, params.limit ?? 0, params.offset ?? 0, params.q ?? '', params.slim ? 1 : 0, params.customerId ?? '']
      : queryKeys.khata,
    queryFn: () => fetchKhataOverview(params),
    enabled,
    placeholderData: params?.customerId ? undefined : (prev) => prev,
  });
}

interface MutationCallbacks {
  onSuccessMessage: (message: string) => void;
  onErrorMessage: (message: string) => void;
}

export function useKhataMutations({ onSuccessMessage, onErrorMessage }: MutationCallbacks) {
  const queryClient = useQueryClient();
  const { t } = useTranslation('ledger');

  const trancheMutation = useMutation({
    mutationFn: postTranchePayment,
    onSuccess: (res) => {
      onSuccessMessage(t('toast.tranchePosted', { voucherNo: res.voucherNo }));
      invalidateLedgerQueries(queryClient);
    },
    onError: (err: Error) => onErrorMessage(apiErrorMessage(err)),
  });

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

  return { trancheMutation, saleMutation, claimMutation };
}
