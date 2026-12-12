import type { AppSection } from './nav-items';
import { normalizeAppSection } from './nav-items';
import { sectionFromPath, SECTION_PATHS } from './section-paths';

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
  q?: string;
  numberFrom?: string;
  numberTo?: string;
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
  'q',
  'numberFrom',
  'numberTo',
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

export function buildNavUrl(section: AppSection, params?: NavParams): string {
  const qs = new URLSearchParams();

  if (params) {
    for (const key of NAV_PARAM_KEYS) {
      const value = params[key];

      if (typeof value === 'string' && value.trim().length > 0) {
        qs.set(key, value.trim());
      }
    }
  }

  const serialized = qs.toString();

  return serialized ? `${SECTION_PATHS[section]}?${serialized}` : SECTION_PATHS[section];
}

export interface ParsedNav {
  section: AppSection;
  params: NavParams;
  isLegacy: boolean;
}

export function parseNavUrl(pathname: string, search: string): ParsedNav {
  const qs = new URLSearchParams(search);
  const rawTab = qs.get('tab');
  const pathSection = sectionFromPath(pathname);

  if (pathSection && !(pathSection === 'dashboard' && rawTab)) {
    return { section: pathSection, params: readNavParams(qs, {}), isLegacy: false };
  }

  const legacy = rawTab ? LEGACY_REDIRECTS[rawTab] : undefined;
  const section = legacy ? legacy.section : normalizeAppSection(rawTab ?? 'dashboard');

  return { section, params: readNavParams(qs, { ...legacy?.params }), isLegacy: true };
}

function readNavParams(qs: URLSearchParams, params: NavParams): NavParams {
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

  return params;
}
