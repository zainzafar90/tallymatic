export const REGISTERS = [
  'sales-invoices', 'sales-returns', 'sales-receipts', 'sales-all', 'supplier-bills', 'purchase-payments', 'purchases-all',
] as const;

export type Register = typeof REGISTERS[number];

export function viewStorageKey(organizationId: string, userId: string, surface: Register | 'dashboard') {
  return 'tezaccount_views_v1:' + [organizationId, userId, surface].map(encodeURIComponent).join(':');
}

export const WIDGETS = [
  'summary', 'receivable', 'payable', 'bank', 'stock', 'cashflow', 'profitLoss',
  'pnlTrend', 'salesReturns', 'topCustomers', 'topSuppliers',
] as const;

export type Widget = typeof WIDGETS[number];

const ORGANIZATION_ONLY = new Set<Widget>(['receivable', 'payable', 'topCustomers', 'topSuppliers']);

export function visibleWidgets(hidden: Widget[], branchScoped: boolean) {
  return WIDGETS.filter(widget => !hidden.includes(widget) && !(branchScoped && ORGANIZATION_ONLY.has(widget)));
}

export interface DashboardView {
  id: string;
  name: string;
  hidden: Widget[];
}

export interface SavedViews {
  active: string;
  views: DashboardView[];
}

export interface ColumnSetting {
  label?: string;
  width?: number;
  hidden?: boolean;
}

export type ColumnSettings = Record<string, ColumnSetting>;

export const MIN_COLUMN_WIDTH = 96;
export const MAX_COLUMN_WIDTH = 800;
export const MAX_VIEW_NAME = 60;

function record(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function readViews(raw: unknown): SavedViews {
  const views: DashboardView[] = [];

  if (!record(raw) || !Array.isArray(raw.views)) {
    return { active: '', views };
  }

  for (const item of raw.views) {
    if (!record(item) || typeof item.id !== 'string' || !item.id || typeof item.name !== 'string' || !item.name.trim()) {
      continue;
    }

    const name = item.name.trim().slice(0, MAX_VIEW_NAME);
    const hidden = WIDGETS.filter(key => Array.isArray(item.hidden) && item.hidden.includes(key));

    if (hidden.length < WIDGETS.length && !views.some(v => v.id === item.id || v.name.toLowerCase() === name.toLowerCase())) {
      views.push({ id: item.id, name, hidden });
    }
  }

  return { active: views.find(v => v.id === raw.active)?.id ?? '', views };
}

export function readColumns(raw: unknown): ColumnSettings {
  const settings: ColumnSettings = {};

  if (!record(raw)) {
    return settings;
  }

  for (const [key, item] of Object.entries(raw)) {
    if (!record(item) || !/^[a-z]+$/i.test(key)) {
      continue;
    }

    const { label, width, hidden } = item;

    settings[key] = {
      hidden: hidden === true,
      label: typeof label === 'string' ? label.trim().slice(0, MAX_VIEW_NAME) : undefined,
      width: typeof width === 'number' && Number.isInteger(width) && width >= MIN_COLUMN_WIDTH && width <= MAX_COLUMN_WIDTH ? width : undefined,
    };
  }

  return settings;
}
