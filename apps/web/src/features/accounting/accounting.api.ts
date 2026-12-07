import type { CreateManualJournalInput, ReverseJournalInput } from '@tallymatic/shared';
import { requestJson } from '../../app/http-client';
import type { AccountingBasis, AccountingStatementsResponse } from './accounting.types';

export interface JournalRegisterDto {
  today: string;
  accounts: Array<{ code: string; name: string; category: string }>;
  journals: Array<{
    id: string;
    voucherType: string;
    voucherNo: string;
    entryDate: string;
    reference: string;
    memo: string;
    status: string;
    reversedByEntryId: string | null;
    reversalOfEntryId: string | null;
    totalDebit: number;
  }>;
}

export interface JournalDetailDto {
  entry: {
    id: string;
    voucherType: string;
    voucherNo: string;
    entryDate: string;
    reference: string;
    memo: string;
    status: string;
    reversalOfEntryId: string | null;
    reversedByEntryId: string | null;
  };
  lines: Array<{
    id: string;
    lineNo: number;
    accountCode: string;
    accountName: string;
    divisionName: string;
    description: string;
    debit: number;
    credit: number;
  }>;
}

export function fetchAccountingStatements(
  basis: AccountingBasis,
  businessUnitId?: string,
  fromDate?: string,
  toDate?: string
): Promise<AccountingStatementsResponse> {
  const qs = new URLSearchParams({ basis });

  if (businessUnitId) {
    qs.set('businessUnitId', businessUnitId);
  }

  if (fromDate) {
    qs.set('fromDate', fromDate);
  }

  if (toDate) {
    qs.set('toDate', toDate);
  }

  return requestJson<AccountingStatementsResponse>(`/api/accounting/statements?${qs.toString()}`);
}

export function fetchJournalRegister(): Promise<JournalRegisterDto> {
  return requestJson<JournalRegisterDto>('/api/accounting/journals');
}

export function fetchJournalDetail(journalId: string): Promise<JournalDetailDto> {
  return requestJson<JournalDetailDto>(`/api/accounting/journals/${encodeURIComponent(journalId)}`);
}

export function postManualJournalVoucher(payload: CreateManualJournalInput) {
  return requestJson<{ ok: boolean; journal: { voucherNo: string } }>('/api/accounting/journals', {
    method: 'POST',
    headers: { 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify(payload),
  });
}

export function postJournalReversal(journalId: string, payload: ReverseJournalInput) {
  return requestJson<{ ok: boolean; reversal: { reversalVoucherNo: string } }>(
    `/api/accounting/journals/${journalId}/reverse`,
    {
      method: 'POST',
      headers: { 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify(payload),
    }
  );
}
