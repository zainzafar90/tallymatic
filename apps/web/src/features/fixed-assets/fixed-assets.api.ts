import { requestJson } from '../../app/http-client';

export interface FixedAssetsOverviewDto {
  today: string;
  hideCostAndMargin?: boolean;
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
    category?: string;
    branchId?: string | null;
    branchName?: string;
    sourceBillId?: string | null;
    sourceBillNumber?: string | null;
    acquisitionDate: string;
    method: string;
    depreciationStartPolicy?: string;
    usefulLifeMonths: number;
    wdvRatePct: number;
    cost: number;
    salvage: number;
    openingAccumulatedDep?: number;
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
    category?: string;
    periodYm: string;
    runDate: string;
    method: string;
    depreciation: number;
    nbvAfter: number;
  }>;
  branches?: Array<{ id: string; code: string; name: string }>;
  assetAccounts?: Array<{ code: string; name: string }>;
  bankAccounts: Array<{ code: string; name: string }>;
}

export const fixedAssetsApi = {
  getOverview: (signal?: AbortSignal) => requestJson<FixedAssetsOverviewDto>('/api/fixed-assets/overview', { signal }),
  register: (body: Record<string, unknown>) =>
    requestJson<{ ok: boolean; asset: { assetCode: string } }>('/api/fixed-assets', {
      method: 'POST',
      headers: { 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify(body),
    }),
  runDepreciation: (body: Record<string, unknown>) =>
    requestJson<{ ok: boolean; processedCount: number }>('/api/fixed-assets/depreciation/run', {
      method: 'POST',
      headers: { 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify(body),
    }),
  dispose: (id: string, body: Record<string, unknown>) =>
    requestJson<{ ok: boolean; asset: { assetCode: string; gainLoss: number } }>(`/api/fixed-assets/${id}/dispose`, {
      method: 'POST',
      headers: { 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify(body),
    }),
};
