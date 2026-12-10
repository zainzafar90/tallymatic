import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { TransitionPdcInput } from '@tallymatic/shared';
import { invalidateLedgerQueries, queryKeys } from '../../app/query-keys';
import {
  fetchBankAccountLedger,
  fetchBankActivity,
  fetchBankReconciliation,
  fetchBankingOverview,
  postBankReconciliation,
  postBankTransfer,
  postCashVoucher,
  postContraPayment,
  postCreatePdc,
  postTransitionPdc,
} from './banking.api';

export function useBankingOverview() {
  return useQuery({
    queryKey: queryKeys.banking,
    queryFn: ({ signal }) => fetchBankingOverview(signal),
  });
}

export function useBankActivity() {
  return useQuery({
    queryKey: [...queryKeys.banking, 'activity'],
    queryFn: ({ signal }) => fetchBankActivity(signal),
  });
}

export function useBankAccountLedger(
  bankAccountId: string | null,
  fromDate?: string,
  toDate?: string,
  page?: { limit: number; offset: number }
) {
  return useQuery({
    queryKey: [...queryKeys.banking, 'ledger', bankAccountId, fromDate ?? '', toDate ?? '', page?.offset ?? 0],
    queryFn: ({ signal }) => fetchBankAccountLedger(bankAccountId ?? '', fromDate, toDate, page, signal),
    enabled: Boolean(bankAccountId),
    placeholderData: keepPreviousData,
  });
}

export function useBankReconciliation(bankAccountId: string | null, asOfDate?: string) {
  return useQuery({
    queryKey: [...queryKeys.banking, 'reconciliation', bankAccountId, asOfDate ?? ''],
    queryFn: ({ signal }) => fetchBankReconciliation(bankAccountId ?? '', asOfDate, signal),
    enabled: Boolean(bankAccountId),
    placeholderData: keepPreviousData,
  });
}

export function useBankingMutations() {
  const queryClient = useQueryClient();

  function refreshAll() {
    void queryClient.invalidateQueries({ queryKey: queryKeys.banking });
    void queryClient.invalidateQueries({ queryKey: queryKeys.purchases });
    invalidateLedgerQueries(queryClient);
  }

  return {
    createPdc: useMutation({ mutationFn: postCreatePdc, onSuccess: refreshAll }),
    transitionPdc: useMutation({
      mutationFn: (args: { pdcId: string; payload: TransitionPdcInput }) =>
        postTransitionPdc(args.pdcId, args.payload),
      onSuccess: refreshAll,
    }),
    transfer: useMutation({ mutationFn: postBankTransfer, onSuccess: refreshAll }),
    voucher: useMutation({ mutationFn: (payload: Parameters<typeof postCashVoucher>[0]) => postCashVoucher(payload), onSuccess: refreshAll }),
    contra: useMutation({ mutationFn: postContraPayment, onSuccess: refreshAll }),
    saveReconciliation: useMutation({ mutationFn: postBankReconciliation, onSuccess: refreshAll }),
  };
}
