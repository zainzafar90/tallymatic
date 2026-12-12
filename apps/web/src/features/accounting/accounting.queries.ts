import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ReverseJournalInput } from '@tezaccount/shared';
import { invalidateLedgerQueries, queryKeys } from '../../app/query-keys';
import {
  fetchAccountingStatements,
  fetchJournalDetail,
  fetchJournalRegister,
  type JournalRegisterParams,
  postJournalReversal,
  postManualJournalVoucher,
} from './accounting.api';
import type { AccountingBasis } from './accounting.types';

export function useAccountingStatements(
  basis: AccountingBasis,
  unitFilter: string,
  fromDate?: string,
  toDate?: string,
  nominalPage?: { limit: number; offset: number }
) {
  return useQuery({
    queryKey: [...queryKeys.accounting(basis, unitFilter), fromDate ?? '', toDate ?? '', nominalPage?.offset ?? 0],
    queryFn: ({ signal }) => fetchAccountingStatements(basis, unitFilter || undefined, fromDate || undefined, toDate || undefined, nominalPage, signal),
    placeholderData: keepPreviousData,
  });
}

export function useJournalRegister(params: JournalRegisterParams) {
  return useQuery({
    queryKey: [...queryKeys.accountingJournals, params],
    queryFn: ({ signal }) => fetchJournalRegister(params, signal),
    placeholderData: keepPreviousData,
  });
}

export function useJournalDetail(journalId: string | null) {
  return useQuery({
    queryKey: [...queryKeys.accountingJournals, 'detail', journalId ?? ''],
    queryFn: ({ signal }) => fetchJournalDetail(journalId ?? '', signal),
    enabled: Boolean(journalId),
  });
}

export function useManualJournalMutations() {
  const queryClient = useQueryClient();

  function refresh() {
    invalidateLedgerQueries(queryClient);
    void queryClient.invalidateQueries({ queryKey: queryKeys.projectsBudgetsOverview });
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
