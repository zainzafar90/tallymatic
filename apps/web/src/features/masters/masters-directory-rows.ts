import type { ParseKeys, TFunction } from 'i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import type { StockFilterValue } from '../../app/nav-items';
import { categoryOptionLabel, orderedCategoriesOf } from './category-options';
import type { MasterEntityTab } from './master-create-drawer';
import type { EditableMasterRecord, MastersOverviewDto } from './masters.types';

export type ApiEntity = 'customers' | 'suppliers' | 'products' | 'business-units';

export interface DirectoryRow {
  id: string;
  entity: ApiEntity;
  code: string;
  name: string;
  details: string;
  categoryLabel?: string;
  salePrice?: number;
  qtyOnHand?: number;
  status: string;
}

type MastersKey = ParseKeys<'masters'>;

export const MASTER_TABS: Array<{ id: MasterEntityTab; labelKey: MastersKey }> = [
  { id: 'customers', labelKey: 'tabs.customers' },
  { id: 'suppliers', labelKey: 'tabs.suppliers' },
  { id: 'products', labelKey: 'tabs.products' },
  { id: 'units', labelKey: 'tabs.units' },
];

export const STOCK_FILTER_OPTIONS: Array<{ id: StockFilterValue; labelKey: MastersKey }> = [
  { id: 'all', labelKey: 'stock.all' },
  { id: 'in_stock', labelKey: 'stock.in_stock' },
  { id: 'low_stock', labelKey: 'stock.low_stock' },
  { id: 'out_of_stock', labelKey: 'stock.out_of_stock' },
  { id: 'oversold', labelKey: 'stock.oversold' },
];

export type MasterStatusFilter = 'active' | 'inactive' | 'all';

export const STATUS_FILTER_OPTIONS: Array<{ id: MasterStatusFilter; labelKey: MastersKey }> = [
  { id: 'active', labelKey: 'statusFilter.active' },
  { id: 'inactive', labelKey: 'statusFilter.inactive' },
  { id: 'all', labelKey: 'statusFilter.all' },
];

export function normalizeMasterStatus(raw: string): MasterStatusFilter {
  if (raw === 'inactive' || raw === 'archived') {
    return 'inactive';
  }

  if (raw === 'all') {
    return 'all';
  }

  return 'active';
}

export function normalizeMasterTab(raw: string): MasterEntityTab {
  if (raw === 'suppliers' || raw === 'products' || raw === 'units') {
    return raw;
  }

  return 'customers';
}

export function matchesStockFilter(qty: number, threshold: number, filter: StockFilterValue): boolean {
  if (filter === 'all') {
    return true;
  }

  if (filter === 'oversold') {
    return qty < 0;
  }

  if (filter === 'out_of_stock') {
    return qty === 0;
  }

  if (filter === 'low_stock') {
    return qty > 0 && qty <= threshold;
  }

  return qty > threshold;
}

export function buildDirectoryRows(params: {
  data: MastersOverviewDto;
  activeTab: MasterEntityTab;
  stockFilter: StockFilterValue;
  statusFilter?: MasterStatusFilter;
  search: string;
  currencyPrefix: string;
  t: TFunction<'masters'>;
}): DirectoryRow[] {
  const { data, activeTab, stockFilter, statusFilter = 'all', search, currencyPrefix, t } = params;
  const term = search.trim().toLowerCase();
  const unitNameById = new Map(data.businessUnits.map((u) => [u.id, u.name]));
  const catNameById = new Map(orderedCategoriesOf(data.categories ?? []).map((c) => [c.id, categoryOptionLabel(c)]));
  const bankNameById = new Map(data.bankAccounts.map((b) => [b.id, `${b.code} ${b.name}`]));

  const unitAccountLabel = (accountId: string | null | undefined): string => {
    if (!accountId) {
      return t('details.sharedTill');
    }

    return bankNameById.get(accountId) ?? t('details.cashbox');
  };

  const filteredProducts = data.products.filter((p) => {
    if (stockFilter !== 'all' && p.productType !== 'stock') {
      return false;
    }

    return matchesStockFilter(p.stockOnHand ?? 0, Number(p.lowStockThreshold ?? 0), stockFilter);
  });

  const rowsByTab: Record<MasterEntityTab, DirectoryRow[]> = {
    customers: data.customers.map((c) => ({
      id: c.id, entity: 'customers', code: c.accountNumber, name: c.businessName,
      details: t('details.customer', { limit: formatDisplayCurrency(c.creditLimit, currencyPrefix), days: c.termDays }), status: c.status,
    })),
    suppliers: data.suppliers.map((s) => ({
      id: s.id, entity: 'suppliers', code: s.accountNumber, name: s.businessName,
      details: t('details.supplier', { warranty: s.defaultSupplierWarrantyDays ?? 0, days: s.termDays }), status: s.status,
    })),
    products: filteredProducts.map((p) => {
      const catLabel = p.categoryId ? catNameById.get(p.categoryId) : null;
      const unitLabel = unitNameById.get(p.defaultBusinessUnitId ?? '') ?? t('details.general');
      const priceLabel = formatDisplayCurrency(p.salePrice, currencyPrefix);
      const stockLabel = p.stockOnHand ?? 0;
      const detailText = catLabel
        ? t('details.productWithCategory', { category: catLabel, unit: unitLabel, stock: stockLabel, price: priceLabel })
        : t('details.product', { unit: unitLabel, stock: stockLabel, price: priceLabel });

      return {
        id: p.id, entity: 'products', code: p.code, name: p.name,
        categoryLabel: catLabel ?? unitLabel,
        salePrice: p.salePrice,
        qtyOnHand: p.stockOnHand ?? 0,
        details: detailText,
        status: p.status,
      };
    }),
    units: data.businessUnits
      .filter((u) => statusFilter === 'all' || u.status === statusFilter)
      .map((u) => ({
        id: u.id, entity: 'business-units', code: u.code, name: u.name,
        details: t('details.unit', { rank: u.priorityRank, account: unitAccountLabel(u.defaultCashAccountId) }),
        status: u.status,
      })),
  };

  return rowsByTab[activeTab].filter(
    (row) => !term || row.name.toLowerCase().includes(term) || row.code.toLowerCase().includes(term)
  );
}

export function findDirectoryRecord(
  data: MastersOverviewDto,
  row: DirectoryRow
): EditableMasterRecord | undefined {
  if (row.entity === 'customers') {
    return data.customers.find((c) => c.id === row.id);
  }

  if (row.entity === 'suppliers') {
    return data.suppliers.find((s) => s.id === row.id);
  }

  if (row.entity === 'products') {
    return data.products.find((p) => p.id === row.id);
  }

  return data.businessUnits.find((u) => u.id === row.id);
}
