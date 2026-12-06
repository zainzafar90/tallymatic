export interface ReportEngineItem {
  id: string;
  name: string;
  category: string;
  presetCount: number;
  planRequired: string;
  supportsCashBasis?: boolean;
  description: string;
  samplePresets: string[];
  entitled: boolean;
}

export interface ReportsCatalogResponse {
  planCode: string;
  totalEngines: number;
  totalPresets: number;
  engines: ReportEngineItem[];
}
