import { requestJson } from '../../app/http-client';
import type { ReportsCatalogResponse } from './reports.types';

export function fetchReportsCatalog(): Promise<ReportsCatalogResponse> {
  return requestJson<ReportsCatalogResponse>('/api/reports/catalog');
}
