import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDebouncedValue } from '../../app/use-debounced-value';
import { Input } from '../../components/ui/input';
import { PaginationBar } from '../../components/ui/pagination-bar';
import { MultiSelect } from '../../components/ui/multi-select';
import { useMastersSearch, type SearchProductHit } from '../masters/masters-search.api';
import { useMastersOverview } from '../masters/masters.queries';
import { PosCatalogGrid } from './pos-catalog-grid';

export interface PosCatalogPanelProps {
  cartQtyById: ReadonlyMap<string, number>;
  currencyPrefix: string;
  onAdd: (prod: SearchProductHit) => void;
}

const POS_PAGE_SIZE = 24;

export function PosCatalogPanel({ cartQtyById, currencyPrefix, onAdd }: PosCatalogPanelProps) {
  const { t } = useTranslation('pos');
  const [search, setSearch] = useState('');
  const [categoryIds, setCategoryIds] = useState<string[]>([]);
  const [page, setPage] = useState(0);
  const debouncedSearch = useDebouncedValue(search, 150);

  const mastersCatsQuery = useMastersOverview({ limit: 1, entity: 'products' });
  const activeCategories = (mastersCatsQuery.data?.categories ?? []).filter((c) => c.status === 'active');

  const catalogQuery = useMastersSearch<SearchProductHit>(
    'products',
    debouncedSearch,
    true,
    POS_PAGE_SIZE,
    { inStock: true, categoryIds },
    page * POS_PAGE_SIZE
  );
  const catalog = catalogQuery.data?.items ?? [];
  const totalCatalog = catalogQuery.data?.total ?? catalog.length;

  useEffect(() => {
    setPage(0);
  }, [debouncedSearch, categoryIds]);

  return (
    <div className="space-y-3 lg:col-span-7">
      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="flex-1">
          <Input placeholder={t('page.searchPlaceholder')} value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        {activeCategories.length > 0 && (
          <MultiSelect
            ariaLabel={t('page.categoryAria')}
            allLabel={t('page.allCategories')}
            countLabel={(count) => t('page.categoriesCount', { count })}
            clearLabel={t('page.clearCategories')}
            value={categoryIds}
            className="w-full sm:w-52"
            options={activeCategories.map((c) => ({ value: c.id, label: c.name }))}
            onChange={setCategoryIds}
          />
        )}
      </div>
      <PosCatalogGrid catalog={catalog} cartQtyById={cartQtyById} currencyPrefix={currencyPrefix} onAdd={onAdd} />
      <PaginationBar page={page} pageSize={POS_PAGE_SIZE} total={totalCatalog} onPageChange={setPage} />
    </div>
  );
}
