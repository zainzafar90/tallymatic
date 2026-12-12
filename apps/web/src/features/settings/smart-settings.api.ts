import { DOCUMENT_PRINT_DEFAULTS, type DocumentPreferences, type ReportPrintPreferences } from '@tezaccount/shared';
import { requestJson } from '../../app/http-client';

export interface SmartModulesDto {
  divisions: boolean;
  warranty: boolean;
  priceLists: boolean;
  chequePrinting: boolean;
  workforce: boolean;
  pos: boolean;
  projects: boolean;
  manufacturing: boolean;
  fixedAssets: boolean;
  fx: boolean;
  quotations: boolean;
  orders: boolean;
  purchaseOrders: boolean;
  pdc: boolean;
}

export interface SmartPreferencesDto extends DocumentPreferences, ReportPrintPreferences {
  defaultInvoiceTemplate: 'mini' | 'urdu' | 'a4_en';
  warnOnOversale: boolean;
  roundOffSales: boolean;
  dateFormat: 'dd-mm-yyyy' | 'dd/mm/yyyy' | 'yyyy-mm-dd';
  zeroCreditLimitPolicy?: 'unlimited' | 'block_credit';
  allowPosCreditSales?: boolean;
}

export interface SmartSettingsResponse {
  modules: SmartModulesDto;
  preferences: SmartPreferencesDto;
  favouriteReports: string[];
}

export const FALLBACK_SMART_SETTINGS: SmartSettingsResponse = {
  modules: {
    divisions: true,
    warranty: true,
    priceLists: true,
    chequePrinting: true,
    workforce: true,
    pos: false,
    projects: false,
    manufacturing: false,
    fixedAssets: false,
    fx: false,
    quotations: true,
    orders: true,
    purchaseOrders: true,
    pdc: true,
  },
  preferences: {
    ...DOCUMENT_PRINT_DEFAULTS,
    defaultInvoiceTemplate: 'mini',
    warnOnOversale: true,
    roundOffSales: false,
    dateFormat: 'dd-mm-yyyy',
    zeroCreditLimitPolicy: 'unlimited',
    allowPosCreditSales: true,
  },
  favouriteReports: [],
};

export function fetchSmartSettings(): Promise<SmartSettingsResponse> {
  return requestJson<SmartSettingsResponse>('/api/settings/smart');
}

export function updateSmartSettings(payload: {
  modules?: Partial<SmartModulesDto>;
  preferences?: Partial<SmartPreferencesDto>;
  favouriteReports?: string[];
}): Promise<{ ok: boolean; settings: SmartSettingsResponse }> {
  return requestJson('/api/settings/smart', {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export function toggleFavouriteReportApi(reportKey: string): Promise<{
  ok: boolean;
  favouriteReports: string[];
  starred: boolean;
}> {
  return requestJson('/api/settings/smart/favourites/toggle', {
    method: 'POST',
    body: JSON.stringify({ reportKey }),
  });
}
