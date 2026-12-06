import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  fetchKhataOverview,
  postCombinedInvoice,
  postTranchePayment,
  postWarrantyClaim,
} from './khata.api';

export const khataQueryKeys = {
  overview: ['khata'] as const,
};

export function useKhataOverview() {
  return useQuery({
    queryKey: khataQueryKeys.overview,
    queryFn: fetchKhataOverview,
  });
}

interface MutationCallbacks {
  onSuccessMessage: (message: string) => void;
  onErrorMessage: (message: string) => void;
}

export function useKhataMutations({ onSuccessMessage, onErrorMessage }: MutationCallbacks) {
  const queryClient = useQueryClient();

  function invalidateLedgerQueries() {
    queryClient.invalidateQueries({ queryKey: ['khata'] });
    queryClient.invalidateQueries({ queryKey: ['accounting'] });
    queryClient.invalidateQueries({ queryKey: ['shelf-warranty'] });
  }

  const trancheMutation = useMutation({
    mutationFn: postTranchePayment,
    onSuccess: (res) => {
      onSuccessMessage(`Posted tranche receipt ${res.voucherNo} and updated division balances & GL.`);
      invalidateLedgerQueries();
    },
    onError: (err: Error) => onErrorMessage(err.message),
  });

  const saleMutation = useMutation({
    mutationFn: postCombinedInvoice,
    onSuccess: (res) => {
      onSuccessMessage(`Posted combined invoice ${res.invoiceNumber} across business units & FIFO stock.`);
      invalidateLedgerQueries();
    },
    onError: (err: Error) => onErrorMessage(err.message),
  });

  const claimMutation = useMutation({
    mutationFn: postWarrantyClaim,
    onSuccess: (res) => {
      onSuccessMessage(`Logged claim ${res.claimNumber} (${res.eligibilityStatus}). Quarantine stock & ledger updated.`);
      invalidateLedgerQueries();
    },
    onError: (err: Error) => onErrorMessage(err.message),
  });

  return { trancheMutation, saleMutation, claimMutation };
}
