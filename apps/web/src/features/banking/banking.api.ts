import type {
  CreatePdcInput,
  PostBankTransferInput,
  PostCashVoucherInput,
  PostContraPaymentInput,
  TransitionPdcInput,
} from '@tallymatic/shared';
import { requestJson } from '../../app/http-client';
import type { BankingOverviewDto } from './banking.types';

export function fetchBankingOverview(): Promise<BankingOverviewDto> {
  return requestJson<BankingOverviewDto>('/api/banking/overview');
}

export function postCreatePdc(payload: CreatePdcInput) {
  return requestJson<{ ok: boolean; pdc: { chequeNumber: string } }>('/api/banking/pdcs', {
    method: 'POST',
    headers: { 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify(payload),
  });
}

export function postTransitionPdc(pdcId: string, payload: TransitionPdcInput) {
  return requestJson<{ ok: boolean; pdc: { status: string; settlementVoucherNo: string | null } }>(
    `/api/banking/pdcs/${pdcId}/transition`,
    {
      method: 'POST',
      headers: { 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify(payload),
    }
  );
}

export function postBankTransfer(payload: PostBankTransferInput) {
  return requestJson<{ ok: boolean; transfer: { voucherNo: string } }>('/api/banking/transfers', {
    method: 'POST',
    headers: { 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify(payload),
  });
}

export function postCashVoucher(payload: PostCashVoucherInput) {
  return requestJson<{ ok: boolean; voucher: { voucherNo: string } }>('/api/banking/vouchers', {
    method: 'POST',
    headers: { 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify(payload),
  });
}

export function postContraPayment(payload: PostContraPaymentInput) {
  return requestJson<{ ok: boolean; contra: { voucherNo: string } }>('/api/banking/contra', {
    method: 'POST',
    headers: { 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify(payload),
  });
}
