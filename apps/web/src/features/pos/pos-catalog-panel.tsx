import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { useDebouncedValue } from '../../app/use-debounced-value';
import { Input } from '../../components/ui/input';
import { MultiSelect } from '../../components/ui/multi-select';
import { PaginationBar } from '../../components/ui/pagination-bar';
import { useMastersSearch, type SearchProductHit } from '../masters/masters-search.api';
import { categoryOptionLabel, orderedCategoriesOf } from '../masters/category-options';
import { useMastersOverview } from '../masters/masters.queries';
import { PosCatalogGrid } from './pos-catalog-grid';
import { resolvePosSearchHit } from './pos-product-search';
import {
  measureGridColumns,
  parsePosSearchQuery,
  stepGridIndex,
  type GridNavDirection,
  type PosCatalogKeyboardHandle,
} from './pos-keyboard-utils';

export interface PosCatalogPanelProps {
  cartQtyById: ReadonlyMap<string, number>;
  currencyPrefix: string;
  searchInputRef?: RefObject<HTMLInputElement | null>;
  catalogNavRef?: RefObject<PosCatalogKeyboardHandle | null>;
  saleEpoch: number;
  onAdd: (prod: SearchProductHit, qty?: number, saleEpoch?: number) => void;
  onAdjustLastQty?: (delta: number) => void;
}

const POS_PAGE_SIZE = 24;

export function PosCatalogPanel({
  cartQtyById,
  currencyPrefix,
  searchInputRef,
  catalogNavRef,
  saleEpoch,
  onAdd,
  onAdjustLastQty,
}: PosCatalogPanelProps) {
  const { t } = useTranslation('pos');
  const gridRef = useRef<HTMLDivElement | null>(null);
  const [search, setSearch] = useState('');
  const [categoryIds, setCategoryIds] = useState<string[]>([]);
  const [page, setPage] = useState(0);
  const [searchFocused, setSearchFocused] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const [flashSeq, setFlashSeq] = useState<{ id: string; seq: number } | null>(null);
  const parsed = parsePosSearchQuery(search);
  const debouncedTerm = useDebouncedValue(parsed.term, 150);

  const mastersCatsQuery = useMastersOverview({ limit: 1, entity: 'products' });
  const activeCategories = orderedCategoriesOf(mastersCatsQuery.data?.categories ?? []).filter((c) => c.status === 'active');

  const catalogQuery = useMastersSearch<SearchProductHit>(
    'products', debouncedTerm, true, POS_PAGE_SIZE, { inStock: true, categoryIds }, page * POS_PAGE_SIZE
  );
  const catalog = catalogQuery.data?.items ?? [];
  const totalCatalog = catalogQuery.data?.total ?? catalog.length;

  useEffect(() => {
    setPage(0);
    setHighlightedIndex(0);
  }, [debouncedTerm, categoryIds]);

  useEffect(() => {
    searchInputRef?.current?.focus();
  }, [searchInputRef]);

  function commitAdd(prod: SearchProductHit, qty: number, clearInput: boolean, epoch = saleEpoch) {
    onAdd(prod, qty, epoch);
    setFlashSeq((prev) => ({ id: prod.id, seq: (prev?.seq ?? 0) + 1 }));

    if (clearInput) {
      setSearch('');
      setHighlightedIndex(0);
    }
  }

  function moveHighlight(dir: GridNavDirection) {
    if (catalog.length === 0) {
      return;
    }

    const cols = search ? 1 : measureGridColumns(gridRef.current);

    setHighlightedIndex((idx) => stepGridIndex(idx, catalog.length, cols, dir));
    searchInputRef?.current?.focus({ preventScroll: true });
  }

  async function submitSearchAdd() {
    const epoch = saleEpoch;
    const hit = await resolvePosSearchHit(catalog, parsed.term, debouncedTerm, categoryIds, highlightedIndex);

    if (hit) {
      commitAdd(hit.product, parsed.qty, hit.matchedTerm || Boolean(search), epoch);
    }
  }

  if (catalogNavRef) {
    catalogNavRef.current = {
      move: moveHighlight,
      addHighlighted: () => void submitSearchAdd(),
      typeChar: (ch: string) => {
        searchInputRef?.current?.focus({ preventScroll: true });
        setSearch((prev) => prev + ch);
      },
      hasSearchText: () => search.length > 0,
    };
  }

  function handleSearchKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Escape' && search) {
      event.preventDefault();
      setSearch('');
      setHighlightedIndex(0);

      return;
    }

    if (!search && (event.key === '+' || event.key === '=' || event.key === '-')) {
      event.preventDefault();
      onAdjustLastQty?.(event.key === '-' ? -1 : 1);

      return;
    }

    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      moveHighlight(event.key === 'ArrowDown' ? 'down' : 'up');

      return;
    }

    if (!search && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      event.preventDefault();
      moveHighlight(event.key === 'ArrowRight' ? 'right' : 'left');

      return;
    }

    if (event.key !== 'Enter' || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }

    event.preventDefault();
    void submitSearchAdd();
  }

  const activeIndex = searchFocused && catalog.length > 0
    ? Math.min(highlightedIndex, catalog.length - 1)
    : -1;

  return (
    <div className="flex min-h-0 min-w-0 flex-col gap-3 @container">
      <div className="flex shrink-0 flex-row gap-2">
        <div className="relative flex-1">
          <Input
            ref={searchInputRef} data-pos-search="true" placeholder={t('page.searchPlaceholder')}
            value={search} onFocus={() => setSearchFocused(true)} onBlur={() => setSearchFocused(false)}
            onKeyDown={handleSearchKeyDown} onChange={(e) => setSearch(e.target.value)}
            className={parsed.qty > 1 ? 'pe-12' : undefined}
          />
          {parsed.qty > 1 && (
            <div className="pointer-events-none absolute inset-y-0 end-2.5 flex items-center">
              <span className="font-mono-num rounded bg-emerald-600 px-1.5 py-0.5 text-[10px] font-bold text-white">
                ×{parsed.qty}
              </span>
            </div>
          )}
        </div>
        {activeCategories.length > 0 && (
          <MultiSelect
            ariaLabel={t('page.categoryAria')} allLabel={t('page.allCategories')}
            countLabel={(count) => t('page.categoriesCount', { count })} clearLabel={t('page.clearCategories')}
            searchPlaceholder={t('page.searchCategories')} value={categoryIds} className="w-52"
            options={activeCategories.map((c) => ({ value: c.id, label: categoryOptionLabel(c) }))} onChange={setCategoryIds}
          />
        )}
      </div>
      <div data-pos-catalog-scroll="true" tabIndex={-1} className="min-h-0 flex-1 overflow-y-auto overscroll-contain pe-1">
        <PosCatalogGrid
          gridRef={gridRef} catalog={catalog} cartQtyById={cartQtyById} currencyPrefix={currencyPrefix}
          highlightedIndex={activeIndex} externalFlash={flashSeq}
          onAdd={(prod) => commitAdd(prod, parsed.qty, parsed.qty > 1)}
        />
      </div>
      <div className="shrink-0">
        <PaginationBar page={page} pageSize={POS_PAGE_SIZE} total={totalCatalog} onPageChange={setPage} />
      </div>
    </div>
  );
}
