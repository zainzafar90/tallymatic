import { requestJson } from '../../app/http-client';

export interface FixedAssetsOverviewDto {
  today: string;
  currentPeriodYm: string;
  summary: {
    assetCount: number;
    activeCount: number;
    totalCost: number;
    totalAccumulatedDep: number;
    totalNetBookValue: number;
  };
  assets: Array<{
    id: string;
    assetCode: string;
    name: string;
    acquisitionDate: string;
    method: string;
    usefulLifeMonths: number;
    wdvRatePct: number;
    cost: number;
    salvage: number;
    accumulatedDep: number;
    netBookValue: number;
    lastDepreciationDate: string | null;
    disposalDate: string | null;
    disposalGainLoss: number | null;
    status: string;
  }>;
  depreciationRuns: Array<{
    id: string;
    assetCode: string;
    assetName: string;
    periodYm: string;
    runDate: string;
    method: string;
    depreciation: number;
    nbvAfter: number;
  }>;
  bankAccounts: Array<{ code: string; name: string }>;
}

export const fixedAssetsApi = {
  getOverview: () => requestJson<FixedAssetsOverviewDto>('/api/fixed-assets/overview'),
  register: (body: Record<string, unknown>) =>
    requestJson<{ ok: boolean; asset: { assetCode: string } }>('/api/fixed-assets', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  runDepreciation: (body: Record<string, unknown>) =>
    requestJson<{ ok: boolean; processedCount: number }>('/api/fixed-assets/depreciation/run', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  dispose: (id: string, body: Record<string, unknown>) =>
    requestJson<{ ok: boolean; asset: { assetCode: string; gainLoss: number } }>(`/api/fixed-assets/${id}/dispose`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
};
