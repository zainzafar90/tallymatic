import { useMastersSearch, type SearchPartyHit } from '../features/masters/masters-search.api';
import type { PaletteSearchHits } from './palette-entries';
import { useDebouncedValue } from './use-debounced-value';

const MIN_QUERY_LENGTH = 2;
const HITS_PER_TYPE = 5;

export function usePaletteSearch(query: string, enabled: boolean): PaletteSearchHits {
  const debounced = useDebouncedValue(query.trim(), 250);
  const active = enabled && debounced.length >= MIN_QUERY_LENGTH;
  const customers = useMastersSearch<SearchPartyHit>('customers', debounced, active, HITS_PER_TYPE);
  const suppliers = useMastersSearch<SearchPartyHit>('suppliers', debounced, active, HITS_PER_TYPE);
  const products = useMastersSearch('products', debounced, active, HITS_PER_TYPE);

  if (!active) {
    return {};
  }

  return { customers: customers.data, suppliers: suppliers.data, products: products.data };
}
