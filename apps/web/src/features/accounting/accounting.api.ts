import type { DocumentDraftRef, CreateManualJournalInput, ReverseJournalInput } from '@tezaccount/shared';
import { requestJson } from '../../app/http-client';
import type { AccountingBasis, AccountingStatementsResponse } from './accounting.types';

export interface JournalRegisterDto {
  today: string;
  totalEntries: number;
  filteredTotalDebit: number | null;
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
  canPrint: boolean;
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
  toDate?: string,
  nominalPage?: { limit: number; offset: number },
  signal?: AbortSignal
): Promise<AccountingStatementsResponse> {
  const qs = new URLSearchParams({ basis });

  if (nominalPage) {
    qs.set('limit', String(nominalPage.limit));
    qs.set('offset', String(nominalPage.offset));
  }

  if (businessUnitId) {
    qs.set('businessUnitId', businessUnitId);
  }

  if (fromDate) {
    qs.set('fromDate', fromDate);
  }

  if (toDate) {
    qs.set('toDate', toDate);
  }

  return requestJson<AccountingStatementsResponse>(`/api/accounting/statements?${qs.toString()}`, { signal });
}

export interface JournalRegisterParams {
  limit: number;
  offset: number;
  q?: string;
  dateFrom?: string;
  dateTo?: string;
}

export function fetchJournalRegister(params: JournalRegisterParams, signal?: AbortSignal): Promise<JournalRegisterDto> {
  const qs = new URLSearchParams({ limit: String(params.limit), offset: String(params.offset) });

  for (const key of ['q', 'dateFrom', 'dateTo'] as const) {
    const value = params[key];

    if (value) {
      qs.set(key, value);
    }
  }

  return requestJson<JournalRegisterDto>(`/api/accounting/journals?${qs.toString()}`, { signal });
}

export function fetchJournalDetail(journalId: string, signal?: AbortSignal): Promise<JournalDetailDto> {
  return requestJson<JournalDetailDto>(`/api/accounting/journals/${encodeURIComponent(journalId)}`, { signal });
}

export function postManualJournalVoucher(payload: CreateManualJournalInput & { draft?: DocumentDraftRef }) {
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
