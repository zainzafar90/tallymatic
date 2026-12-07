import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocale } from '../../app/locale-context';
import { invalidateLedgerQueries, queryKeys } from '../../app/query-keys';
import {
  fetchKhataOverview,
  type KhataOverviewParams,
  postCombinedInvoice,
  postTranchePayment,
  postWarrantyClaim,
} from './khata.api';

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
  const { t } = useLocale();

  const trancheMutation = useMutation({
    mutationFn: postTranchePayment,
    onSuccess: (res) => {
      onSuccessMessage(`${t.toastTranchePosted}: ${res.voucherNo}`);
      invalidateLedgerQueries(queryClient);
    },
    onError: (err: Error) => onErrorMessage(err.message),
  });

  const saleMutation = useMutation({
    mutationFn: postCombinedInvoice,
    onSuccess: (res) => {
      onSuccessMessage(`${t.toastInvoicePosted}: ${res.invoiceNumber}`);
      invalidateLedgerQueries(queryClient);
    },
    onError: (err: Error) => onErrorMessage(err.message),
  });

  const claimMutation = useMutation({
    mutationFn: postWarrantyClaim,
    onSuccess: (res) => {
      onSuccessMessage(`${t.toastClaimLogged}: ${res.claimNumber}`);
      invalidateLedgerQueries(queryClient);
    },
    onError: (err: Error) => onErrorMessage(err.message),
  });

  return { trancheMutation, saleMutation, claimMutation };
}
