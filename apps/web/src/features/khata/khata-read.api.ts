import { requestJson } from '../../app/http-client';
import type { CustomerKhataView, KhataOverviewResponse, PartyTimelineResponse } from './khata.types';

export interface KhataOverviewParams {
  limit?: number;
  offset?: number;
  q?: string;
  slim?: boolean;
  customerId?: string;
  showZero?: boolean;
}

export interface PartyTimelineParams {
  fromDate?: string;
  toDate?: string;
  limit?: number;
}

export function fetchKhataOverview(
  params?: KhataOverviewParams,
  signal?: AbortSignal
): Promise<KhataOverviewResponse> {
  if (!params) {
    return requestJson<KhataOverviewResponse>('/api/khata/overview', { signal });
  }

  const qs = new URLSearchParams();

  if (params.limit !== undefined) {
    qs.set('limit', String(params.limit));
  }

  if (params.offset !== undefined && params.offset > 0) {
    qs.set('offset', String(params.offset));
  }

  if (params.q && params.q.trim()) {
    qs.set('q', params.q.trim());
  }

  if (params.slim) {
    qs.set('slim', '1');
  }

  if (params.customerId) {
    qs.set('customerId', params.customerId);
  }

  if (params.showZero) {
    qs.set('showZero', '1');
  }

  const suffix = qs.toString() ? `?${qs.toString()}` : '';

  return requestJson<KhataOverviewResponse>(`/api/khata/overview${suffix}`, { signal });
}

export function fetchKhataCustomerDetail(
  customerId: string,
  signal?: AbortSignal
): Promise<{ customer: CustomerKhataView }> {
  return requestJson<{ customer: CustomerKhataView }>(
    `/api/khata/customers/${encodeURIComponent(customerId)}`,
    { signal }
  );
}

export function fetchPartyTimeline(
  customerId: string,
  params?: PartyTimelineParams,
  signal?: AbortSignal
): Promise<PartyTimelineResponse> {
  const qs = new URLSearchParams();

  if (params?.fromDate) {
    qs.set('fromDate', params.fromDate);
  }

  if (params?.toDate) {
    qs.set('toDate', params.toDate);
  }

  if (params?.limit) {
    qs.set('limit', String(params.limit));
  }

  const suffix = qs.toString() ? `?${qs.toString()}` : '';

  return requestJson<PartyTimelineResponse>(
    `/api/khata/customers/${encodeURIComponent(customerId)}/timeline${suffix}`,
    { signal }
  );
}
