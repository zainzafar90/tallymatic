import { useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { Search, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useDebouncedValue } from '../../app/use-debounced-value';
import { useMastersSearch, type SearchProductHit } from '../masters/masters-search.api';
import { PosHandheldResults } from './pos-handheld-results';
import { parsePosSearchQuery, type PosCatalogKeyboardHandle } from './pos-keyboard-utils';
import { resolvePosSearchHit } from './pos-product-search';

export interface PosHandheldViewProps {
  cartQtyById: ReadonlyMap<string, number>;
  currencyPrefix: string;
  searchInputRef: RefObject<HTMLInputElement | null>;
  catalogNavRef: RefObject<PosCatalogKeyboardHandle | null>;
  cart: ReactNode;
  onAdd: (prod: SearchProductHit, qty?: number) => void;
}

const HANDHELD_RESULT_LIMIT = 20;
const NO_CATEGORIES: string[] = [];

export function PosHandheldView({ cartQtyById, currencyPrefix, searchInputRef, catalogNavRef, cart, onAdd }: PosHandheldViewProps) {
  const { t } = useTranslation('pos');
  const [search, setSearch] = useState('');
  const parsed = parsePosSearchQuery(search);
  const debouncedTerm = useDebouncedValue(parsed.term, 150);
  const isSearching = parsed.term.length > 0;
  const resultsQuery = useMastersSearch<SearchProductHit>(
    'products', debouncedTerm, isSearching, HANDHELD_RESULT_LIMIT, { inStock: true, categoryIds: NO_CATEGORIES }, 0
  );
  const isCurrent = isSearching && debouncedTerm === parsed.term && !resultsQuery.isPlaceholderData;
  const items = isCurrent ? (resultsQuery.data?.items ?? []) : [];

  function pick(prod: SearchProductHit) {
    onAdd(prod, parsed.qty);
    setSearch('');
  }

  async function submitSearch() {
    const hit = await resolvePosSearchHit(items, parsed.term, debouncedTerm, NO_CATEGORIES, 0);

    if (hit) {
      pick(hit.product);
    }
  }

  catalogNavRef.current = {
    move: () => undefined,
    addHighlighted: () => void submitSearch(),
    typeChar: (ch: string) => setSearch((prev) => prev + ch),
    hasSearchText: () => search.length > 0,
  };

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Escape' && search) {
      event.preventDefault();
      setSearch('');

      return;
    }

    if (event.key === 'Enter' && !event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault();
      void submitSearch();
    }
  }

  return (
    <div data-pos-handheld="true" className="flex flex-col gap-3">
      <div className="sticky top-[57px] z-20 -mx-4 bg-white/95 px-4 py-2 backdrop-blur sm:-mx-6 sm:px-6 dark:bg-zinc-900/95">
        <div className="relative">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-zinc-400" />
          <input
            ref={searchInputRef}
            type="search"
            enterKeyHint="search"
            data-pos-search="true"
            aria-label={t('page.searchPlaceholder')}
            placeholder={t('page.handheldSearchPlaceholder')}
            value={search}
            onKeyDown={handleKeyDown}
            onChange={(e) => setSearch(e.target.value)}
            className="h-11 w-full rounded-xl border border-zinc-950/15 bg-white ps-9 pe-10 text-base text-zinc-950 outline-none placeholder:text-zinc-400 focus:border-emerald-600 focus:ring-2 focus:ring-emerald-500/25 dark:border-white/15 dark:bg-zinc-900 dark:text-white [&::-webkit-search-cancel-button]:hidden"
          />
          {search && (
            <button
              type="button"
              aria-label={t('page.clearSearch')}
              onClick={() => {
                setSearch('');
                searchInputRef.current?.focus();
              }}
              className="absolute end-1 top-1/2 flex size-9 -translate-y-1/2 cursor-pointer items-center justify-center rounded-lg text-zinc-500"
            >
              <X className="size-4" />
            </button>
          )}
        </div>
      </div>

      {isSearching ? (
        <PosHandheldResults
          items={items} query={parsed.term} isSearching={!isCurrent || resultsQuery.isFetching}
          cartQtyById={cartQtyById} currencyPrefix={currencyPrefix} onPick={pick}
        />
      ) : (
        cart
      )}
    </div>
  );
}
