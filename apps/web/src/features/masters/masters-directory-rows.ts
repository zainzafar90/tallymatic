import { formatCurrency } from '../../app/format-currency';
import type { StockFilterValue } from '../../app/nav-items';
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

export const MASTER_TABS: Array<{ id: MasterEntityTab; label: string }> = [
  { id: 'customers', label: 'Customers' },
  { id: 'suppliers', label: 'Suppliers' },
  { id: 'products', label: 'Products' },
  { id: 'units', label: 'Divisions' },
];

export const STOCK_FILTER_OPTIONS: Array<{ id: StockFilterValue; label: string }> = [
  { id: 'all', label: 'All Stock' },
  { id: 'in_stock', label: 'In Stock' },
  { id: 'low_stock', label: 'Low Stock' },
  { id: 'out_of_stock', label: 'Out of Stock' },
  { id: 'oversold', label: 'Oversold' },
];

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
  search: string;
  currencyPrefix: string;
}): DirectoryRow[] {
  const { data, activeTab, stockFilter, search, currencyPrefix } = params;
  const term = search.trim().toLowerCase();
  const unitNameById = new Map(data.businessUnits.map((u) => [u.id, u.name]));
  const catNameById = new Map((data.categories ?? []).map((c) => [c.id, c.name]));
  const bankNameById = new Map(data.bankAccounts.map((b) => [b.id, `${b.code} ${b.name}`]));

  const filteredProducts = data.products.filter((p) => {
    if (stockFilter !== 'all' && p.productType !== 'stock') {
      return false;
    }

    return matchesStockFilter(p.stockOnHand ?? 0, Number(p.lowStockThreshold ?? 0), stockFilter);
  });

  const rowsByTab: Record<MasterEntityTab, DirectoryRow[]> = {
    customers: data.customers.map((c) => ({
      id: c.id, entity: 'customers', code: c.accountNumber, name: c.businessName,
      details: `Limit ${formatCurrency(c.creditLimit, currencyPrefix)} · ${c.termDays}d`, status: c.status,
    })),
    suppliers: data.suppliers.map((s) => ({
      id: s.id, entity: 'suppliers', code: s.accountNumber, name: s.businessName,
      details: `Shelf warranty ${s.defaultSupplierWarrantyDays ?? 0}d · ${s.termDays}d`, status: s.status,
    })),
    products: filteredProducts.map((p) => {
      const catLabel = p.categoryId ? catNameById.get(p.categoryId) : null;
      const unitLabel = unitNameById.get(p.defaultBusinessUnitId ?? '') ?? 'General';
      const prefixLabel = catLabel ? `${catLabel} · ` : '';

      return {
        id: p.id, entity: 'products', code: p.code, name: p.name,
        categoryLabel: catLabel ?? unitLabel,
        salePrice: p.salePrice,
        qtyOnHand: p.stockOnHand ?? 0,
        details: `${prefixLabel}${unitLabel} · Stock: ${p.stockOnHand ?? 0} · Sale ${formatCurrency(p.salePrice, currencyPrefix)}`,
        status: p.status,
      };
    }),
    units: data.businessUnits.map((u) => ({
      id: u.id, entity: 'business-units', code: u.code, name: u.name,
      details: `Rank #${u.priorityRank} · ${u.defaultCashAccountId ? (bankNameById.get(u.defaultCashAccountId) ?? 'Cashbox') : 'Shared Till'}`,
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
