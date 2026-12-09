import { useMutation, useQueryClient } from '@tanstack/react-query';
import { invalidateLedgerQueries } from '../../app/query-keys';
import { postReceivePdc, postTranchePayment } from './khata.api';
import type { ReceiveRequest } from './receive-payment-request';

export interface ReceiveResult {
  route: ReceiveRequest['route'];
  reference: string;
}

async function postReceive(request: ReceiveRequest, idempotencyKey: string): Promise<ReceiveResult> {
  if (request.route === 'pdc') {
    const res = await postReceivePdc(request.body, idempotencyKey);

    return { route: 'pdc', reference: res.pdc.chequeNumber };
  }

  const res = await postTranchePayment({ ...request.body, idempotencyKey });

  return { route: 'tranche', reference: res.voucherNo };
}

export function useReceivePaymentMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: { request: ReceiveRequest; idempotencyKey: string }) =>
      postReceive(input.request, input.idempotencyKey),
    onSuccess: () => {
      void invalidateLedgerQueries(queryClient);
    },
  });
}
