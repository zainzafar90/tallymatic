import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ReverseJournalInput } from '@tallymatic/shared';
import { invalidateLedgerQueries, queryKeys } from '../../app/query-keys';
import {
  fetchAccountingStatements,
  fetchJournalRegister,
  postJournalReversal,
  postManualJournalVoucher,
} from './accounting.api';
import type { AccountingBasis } from './accounting.types';

export function useAccountingStatements(basis: AccountingBasis, unitFilter: string) {
  return useQuery({
    queryKey: queryKeys.accounting(basis, unitFilter),
    queryFn: () => fetchAccountingStatements(basis, unitFilter || undefined),
  });
}

export function useJournalRegister() {
  return useQuery({
    queryKey: queryKeys.accountingJournals,
    queryFn: fetchJournalRegister,
  });
}

export function useManualJournalMutations() {
  const queryClient = useQueryClient();

  function refresh() {
    invalidateLedgerQueries(queryClient);
    void queryClient.invalidateQueries({ queryKey: queryKeys.banking });
  }

  return {
    postJournal: useMutation({ mutationFn: postManualJournalVoucher, onSuccess: refresh }),
    reverseJournal: useMutation({
      mutationFn: (args: { journalId: string; payload: ReverseJournalInput }) =>
        postJournalReversal(args.journalId, args.payload),
      onSuccess: refresh,
    }),
  };
}
