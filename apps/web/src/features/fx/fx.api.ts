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
    baseBalanceMinor: string;
    baseBalance: number;
  }>;
  revaluations: Array<{
    id: string;
    voucherNo: string;
    revaluationDate: string;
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

export function fetchFxOverview(): Promise<FxOverviewDto> {
  return requestJson<FxOverviewDto>('/api/fx/overview');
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
    body: JSON.stringify(payload),
  });
}
