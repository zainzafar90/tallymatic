import { requestJson } from '../../app/http-client';

export interface FxOverviewDto {
  today: string;
  baseCurrency: string;
  supportedCurrencyCount: number;
  currencies: Array<{ code: string; name: string; symbol: string; minorDigits: number }>;
  rates: Array<{ id: string; currencyCode: string; effectiveDate: string; rateToBase: number; source: string }>;
  monetaryAccounts: Array<{
    id: string;
    code: string;
    name: string;
    currencyCode: string;
    foreignBalanceMinor?: string;
    foreignBalance?: number;
    baseBalanceMinor: string;
    baseBalance: number;
  }>;
  revaluations: Array<{
    id: string;
    voucherNo: string;
    revaluationDate: string;
    revaluationKind?: string;
    reversalDate?: string | null;
    accountCode: string;
    accountName: string;
    currencyCode: string;
    foreignBalance: number;
    closingRate: number;
    gainLoss: number;
    gainLossMinor: string;
    notes: string | null;
  }>;
}

export interface FxExposuresDto {
  asOfDate: string;
  baseCurrency: string;
  exposures: Array<{
    kind: 'bank_account' | 'ap_control' | 'lc_liability';
    accountCode: string;
    accountName: string;
    partyId: string | null;
    partyName: string | null;
    currencyCode: string;
    foreignBalance: number;
    historicalBase: number;
  }>;
}

export function fetchFxOverview(signal?: AbortSignal): Promise<FxOverviewDto> {
  return requestJson<FxOverviewDto>('/api/fx/overview', { signal });
}

export function fetchFxExposures(asOfDate?: string, signal?: AbortSignal): Promise<FxExposuresDto> {
  const qs = asOfDate ? `?asOfDate=${encodeURIComponent(asOfDate)}` : '';

  return requestJson<FxExposuresDto>(`/api/fx/exposures${qs}`, { signal });
}

export function postExchangeRate(payload: Record<string, unknown>) {
  return requestJson<{ ok: boolean }>('/api/fx/rates', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function postFxRevaluation(payload: Record<string, unknown>) {
  return requestJson<{ ok: boolean; revaluation: { voucherNo: string } }>('/api/fx/revalue', {
    method: 'POST',
    headers: { 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify(payload),
  });
}

export function postMonthEndRevaluation(payload: Record<string, unknown>) {
  return requestJson<{ ok: boolean; batch: { count: number } }>('/api/fx/revalue-month-end', {
    method: 'POST',
    headers: { 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify(payload),
  });
}
