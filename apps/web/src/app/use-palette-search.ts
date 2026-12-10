import { hasAnySessionPermission, type SessionResponse } from '../features/auth/auth.api';
import { useMastersSearch, type SearchPartyHit } from '../features/masters/masters-search.api';
import type { PaletteSearchHits } from './palette-entries';
import { useDebouncedValue } from './use-debounced-value';

const MIN_QUERY_LENGTH = 2;
const HITS_PER_TYPE = 5;
const CUSTOMER_SEARCH_KEYS = ['customers', 'sales_invoices', 'pos_counter', 'sales_orders', 'sales_quotations', 'tranche_receipts'] as const;
const SUPPLIER_SEARCH_KEYS = ['suppliers', 'purchase_orders', 'supplier_bills', 'supplier_credits', 'supplier_payments'] as const;
const PRODUCT_SEARCH_KEYS = ['products', 'pos_counter', 'sales_invoices', 'purchase_orders', 'supplier_bills', 'warehouses'] as const;

export function usePaletteSearch(query: string, enabled: boolean, session?: SessionResponse | null): PaletteSearchHits {
  const debounced = useDebouncedValue(query.trim(), 250);
  const active = enabled && debounced.length >= MIN_QUERY_LENGTH;
  const allowCustomers = !session || hasAnySessionPermission(session, CUSTOMER_SEARCH_KEYS, 'view');
  const allowSuppliers = !session || hasAnySessionPermission(session, SUPPLIER_SEARCH_KEYS, 'view');
  const allowProducts = !session || hasAnySessionPermission(session, PRODUCT_SEARCH_KEYS, 'view');
  const customers = useMastersSearch<SearchPartyHit>('customers', debounced, active && allowCustomers, HITS_PER_TYPE);
  const suppliers = useMastersSearch<SearchPartyHit>('suppliers', debounced, active && allowSuppliers, HITS_PER_TYPE);
  const products = useMastersSearch('products', debounced, active && allowProducts, HITS_PER_TYPE);

  if (!active) {
    return {};
  }

  return {
    customers: allowCustomers ? customers.data : undefined,
    suppliers: allowSuppliers ? suppliers.data : undefined,
    products: allowProducts ? products.data : undefined,
  };
}
