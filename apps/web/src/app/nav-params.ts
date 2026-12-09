import type { AppSection } from './nav-items';
import { normalizeAppSection } from './nav-items';

export type StockFilterValue = 'all' | 'in_stock' | 'low_stock' | 'out_of_stock' | 'oversold';
export type NavActionValue = 'new' | 'pay' | 'credit';

export interface NavParams {
  customerId?: string;
  supplierId?: string;
  invoiceId?: string;
  billId?: string;
  poId?: string;
  quoteId?: string;
  quoteDocType?: 'SQ' | 'SO';
  reportId?: string;
  fromDate?: string;
  toDate?: string;
  stockFilter?: StockFilterValue;
  action?: NavActionValue;
  settingsTab?: string;
  bankingTab?: string;
  bankAccountId?: string;
}

export type NavigateFn = (section: AppSection, params?: NavParams) => void;

const NAV_PARAM_KEYS: Array<keyof NavParams> = [
  'customerId',
  'supplierId',
  'invoiceId',
  'billId',
  'poId',
  'quoteId',
  'quoteDocType',
  'reportId',
  'fromDate',
  'toDate',
  'stockFilter',
  'action',
  'settingsTab',
  'bankingTab',
  'bankAccountId',
];

const VALID_STOCK_FILTERS = new Set<string>(['all', 'in_stock', 'low_stock', 'out_of_stock', 'oversold']);
const VALID_ACTIONS = new Set<string>(['new', 'pay', 'credit']);

const LEGACY_REDIRECTS: Record<string, { section: AppSection; params?: NavParams }> = {
  masters: { section: 'inventory-products' },
  'sales-pipeline': { section: 'sales-orders' },
  platform: { section: 'settings', params: { settingsTab: 'import-plan' } },
};

export function buildNavSearch(section: AppSection, params?: NavParams): string {
  const qs = new URLSearchParams();

  if (section !== 'dashboard') {
    qs.set('tab', section);
  }

  if (params) {
    for (const key of NAV_PARAM_KEYS) {
      const value = params[key];

      if (typeof value === 'string' && value.trim().length > 0) {
        qs.set(key, value.trim());
      }
    }
  }

  const serialized = qs.toString();

  return serialized ? `?${serialized}` : '';
}

export function parseNavSearch(search: string): { section: AppSection; params: NavParams } {
  const qs = new URLSearchParams(search);
  const rawTab = qs.get('tab') ?? 'dashboard';
  const legacy = LEGACY_REDIRECTS[rawTab];
  const section = legacy ? legacy.section : normalizeAppSection(rawTab);
  const params: NavParams = { ...legacy?.params };

  for (const key of NAV_PARAM_KEYS) {
    const raw = qs.get(key)?.trim();

    if (!raw) {
      continue;
    }

    if (key === 'stockFilter') {
      if (VALID_STOCK_FILTERS.has(raw)) {
        params.stockFilter = raw as StockFilterValue;
      }
    } else if (key === 'action') {
      if (VALID_ACTIONS.has(raw)) {
        params.action = raw as NavActionValue;
      }
    } else if (key === 'quoteDocType') {
      if (raw === 'SQ' || raw === 'SO') {
        params.quoteDocType = raw;
      }
    } else {
      params[key] = raw;
    }
  }

  return { section, params };
}
