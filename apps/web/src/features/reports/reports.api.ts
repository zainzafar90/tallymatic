import { requestJson } from '../../app/http-client';
import type { ReportRunResult, ReportsCatalogResponse } from './reports.types';

export interface RunReportPayload {
  engineId: string;
  presetName?: string;
  fromDate?: string;
  toDate?: string;
  basis: 'accrual' | 'cash';
  businessUnitId?: string;
  partyId?: string;
  year?: number;
  dataset?: 'sales' | 'purchases' | 'bank' | 'nominal';
}

export function fetchReportsCatalog(): Promise<ReportsCatalogResponse> {
  return requestJson<ReportsCatalogResponse>('/api/reports/catalog');
}

export function runReportEngineApi(payload: RunReportPayload): Promise<{ ok: boolean; report: ReportRunResult }> {
  return requestJson('/api/reports/run', { method: 'POST', body: JSON.stringify(payload) });
}

export async function downloadReportExport(payload: RunReportPayload & { format: 'xlsx' | 'csv' | 'pdf' }): Promise<void> {
  const res = await fetch('/api/reports/export', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    throw new Error(`Export failed (${res.status})`);
  }

  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');

  link.href = url;
  link.download = `${payload.engineId}.${payload.format}`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
