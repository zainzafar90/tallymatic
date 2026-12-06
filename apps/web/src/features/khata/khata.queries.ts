import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocale } from '../../app/locale-context';
import { invalidateLedgerQueries, queryKeys } from '../../app/query-keys';
import {
  fetchKhataOverview,
  postCombinedInvoice,
  postTranchePayment,
  postWarrantyClaim,
} from './khata.api';

export function useKhataOverview(enabled = true) {
  return useQuery({
    queryKey: queryKeys.khata,
    queryFn: fetchKhataOverview,
    enabled,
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
