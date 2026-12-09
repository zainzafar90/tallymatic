import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { PostCashVoucherInput } from '@tallymatic/shared';
import { invalidateLedgerQueries, queryKeys } from '../../app/query-keys';
import { postCashVoucher } from './banking.api';

export function useQuickExpenseMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (vars: { payload: PostCashVoucherInput; idempotencyKey: string }) =>
      postCashVoucher(vars.payload, vars.idempotencyKey),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.banking });
      invalidateLedgerQueries(queryClient);
    },
  });
}
