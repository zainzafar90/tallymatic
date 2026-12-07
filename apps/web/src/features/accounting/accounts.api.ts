import type { CreateAccountInput, UpdateAccountInput } from '@tallymatic/shared';
import { requestJson } from '../../app/http-client';

export interface AccountSectionDto {
  id: string;
  code: string;
  name: string;
  category: string;
}

export interface CoaAccountDto {
  id: string;
  code: string;
  name: string;
  description: string;
  category: string;
  sectionId: string;
  sectionCode: string;
  sectionName: string;
  currencyCode: string;
  isBankOrCash: boolean;
  isControlAccount: boolean;
  allowPaymentReceipt: boolean;
  allowOverdraft: boolean;
  bankName: string | null;
  bankAccountNo: string | null;
  iban: string | null;
  isSystemAccount: boolean;
  status: string;
  balanceMinor: string;
  balance: number;
  lineCount: number;
}

export interface ChartOfAccountsResponse {
  today: string;
  sections: AccountSectionDto[];
  accounts: CoaAccountDto[];
  summary: {
    totalAccounts: number;
    activeAccounts: number;
    bankAndCashCount: number;
  };
}

export interface ActiveBankAccountDto {
  id: string;
  code: string;
  name: string;
  sectionId: string;
  allowPaymentReceipt: boolean;
  allowOverdraft: boolean;
  bankName: string | null;
  bankAccountNo: string | null;
  iban: string | null;
  isSystemAccount: boolean;
  balanceMinor: string;
  balance: number;
}

export interface ActiveBankAccountsResponse {
  today: string;
  bankSectionId: string | null;
  accounts: ActiveBankAccountDto[];
}

export function fetchChartOfAccounts(): Promise<ChartOfAccountsResponse> {
  return requestJson<ChartOfAccountsResponse>('/api/accounting/accounts');
}

export function fetchActiveBankAccounts(): Promise<ActiveBankAccountsResponse> {
  return requestJson<ActiveBankAccountsResponse>('/api/banking/accounts');
}

export function postCreateAccount(payload: CreateAccountInput & { idempotencyKey?: string }) {
  const { idempotencyKey, ...body } = payload;

  return requestJson<{ ok: boolean; account: { id: string; code: string; name: string } }>('/api/accounting/accounts', {
    method: 'POST',
    headers: { 'Idempotency-Key': idempotencyKey ?? crypto.randomUUID() },
    body: JSON.stringify(body),
  });
}

export function patchUpdateAccount(accountId: string, payload: UpdateAccountInput) {
  return requestJson<{ ok: boolean; account: CoaAccountDto }>(`/api/accounting/accounts/${accountId}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}
