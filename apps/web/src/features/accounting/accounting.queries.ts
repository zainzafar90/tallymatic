import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ReverseJournalInput } from '@tallymatic/shared';
import { invalidateLedgerQueries, queryKeys } from '../../app/query-keys';
import {
  fetchAccountingStatements,
  fetchJournalDetail,
  fetchJournalRegister,
  postJournalReversal,
  postManualJournalVoucher,
} from './accounting.api';
import type { AccountingBasis } from './accounting.types';

export function useAccountingStatements(basis: AccountingBasis, unitFilter: string, fromDate?: string, toDate?: string) {
  return useQuery({
    queryKey: [...queryKeys.accounting(basis, unitFilter), fromDate ?? '', toDate ?? ''],
    queryFn: () => fetchAccountingStatements(basis, unitFilter || undefined, fromDate || undefined, toDate || undefined),
    placeholderData: keepPreviousData,
  });
}

export function useJournalRegister() {
  return useQuery({
    queryKey: queryKeys.accountingJournals,
    queryFn: fetchJournalRegister,
  });
}

export function useJournalDetail(journalId: string | null) {
  return useQuery({
    queryKey: [...queryKeys.accountingJournals, 'detail', journalId ?? ''],
    queryFn: () => fetchJournalDetail(journalId ?? ''),
    enabled: Boolean(journalId),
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
