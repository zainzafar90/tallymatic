import type { DocumentDraftRef,
  CreateBankReconciliationInput,
  CreatePdcInput,
  PostBankTransferInput,
  PostCashVoucherInput,
  PostContraPaymentInput,
  TransitionPdcInput,
} from '@tezaccount/shared';
import { requestJson } from '../../app/http-client';
import type {
  BankActivityRowDto,
  BankLedgerDto,
  BankReconciliationWorkspaceDto,
  BankingOverviewDto,
  ExpenseFormDto,
} from './banking.types';

export function fetchBankingOverview(signal?: AbortSignal): Promise<BankingOverviewDto> {
  return requestJson<BankingOverviewDto>('/api/banking/overview', { signal });
}

export function fetchExpenseForm(signal?: AbortSignal): Promise<ExpenseFormDto> {
  return requestJson<ExpenseFormDto>('/api/banking/expense-form', { signal });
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

export function postBankTransfer(payload: PostBankTransferInput & { draft?: DocumentDraftRef }) {
  return requestJson<{ ok: boolean; transfer: { voucherNo: string } }>('/api/banking/transfers', {
    method: 'POST',
    headers: { 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify(payload),
  });
}

export function postCashVoucher(payload: PostCashVoucherInput & { draft?: DocumentDraftRef }, idempotencyKey: string = crypto.randomUUID()) {
  return requestJson<{ ok: boolean; voucher: { voucherNo: string } }>('/api/banking/vouchers', {
    method: 'POST',
    headers: { 'Idempotency-Key': idempotencyKey },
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

export function fetchBankActivity(signal?: AbortSignal): Promise<{ rows: BankActivityRowDto[] }> {
  return requestJson<{ rows: BankActivityRowDto[] }>('/api/banking/activity', { signal });
}

export function fetchBankAccountLedger(
  bankAccountId: string,
  fromDate?: string,
  toDate?: string,
  page?: { limit: number; offset: number },
  signal?: AbortSignal
): Promise<BankLedgerDto> {
  const qs = new URLSearchParams();

  if (page) {
    qs.set('limit', String(page.limit));
    qs.set('offset', String(page.offset));
  }

  if (fromDate) {
    qs.set('fromDate', fromDate);
  }

  if (toDate) {
    qs.set('toDate', toDate);
  }

  const suffix = qs.toString() ? `?${qs.toString()}` : '';

  return requestJson<BankLedgerDto>(`/api/banking/accounts/${bankAccountId}/ledger${suffix}`, { signal });
}

export function fetchBankReconciliation(bankAccountId: string, asOfDate?: string, signal?: AbortSignal): Promise<BankReconciliationWorkspaceDto> {
  const suffix = asOfDate ? `?asOfDate=${encodeURIComponent(asOfDate)}` : '';

  return requestJson<BankReconciliationWorkspaceDto>(`/api/banking/accounts/${bankAccountId}/reconciliation${suffix}`, { signal });
}

export function postBankReconciliation(payload: CreateBankReconciliationInput) {
  return requestJson<{ ok: boolean; reconciliation: { id: string; difference: number; matchedCount: number } }>(
    '/api/banking/reconciliations',
    {
      method: 'POST',
      headers: { 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify(payload),
    }
  );
}
