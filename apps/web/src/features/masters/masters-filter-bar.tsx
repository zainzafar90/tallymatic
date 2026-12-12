import { Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { StockFilterValue } from '../../app/nav-items';
import { Button } from '../../components/ui/button';
import { DirectoryStatus } from './directory-filters';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import type { MasterEntityTab } from './master-create-drawer';
import { categoryOptionLabel, orderedCategoriesOf } from './category-options';
import {
  MASTER_TABS,
  STOCK_FILTER_OPTIONS,
  type MasterStatusFilter,
} from './masters-directory-rows';
import type { BusinessUnitMasterDto, CategoryMasterDto } from './masters.types';

export interface MastersFilterBarProps {
  showTabs: boolean;
  visibleTabs: typeof MASTER_TABS;
  activeTab: MasterEntityTab;
  isProducts: boolean;
  statusFilter: MasterStatusFilter;
  stockFilter: StockFilterValue;
  categoryId: string;
  categories: CategoryMasterDto[];
  businessUnits: BusinessUnitMasterDto[];
  businessUnitId: string;
  onUnitChange: (value: string) => void;
  search: string;
  onTabChange: (tab: MasterEntityTab) => void;
  onStatusFilterChange: (status: MasterStatusFilter) => void;
  onStockFilterChange: (filter: StockFilterValue) => void;
  onCategoryChange: (categoryId: string) => void;
  onSearchChange: (value: string) => void;
}

export function MastersFilterBar({
  showTabs,
  visibleTabs,
  activeTab,
  isProducts,
  statusFilter,
  stockFilter,
  categoryId,
  categories,
  businessUnits,
  businessUnitId,
  onUnitChange,
  search,
  onTabChange,
  onStatusFilterChange,
  onStockFilterChange,
  onCategoryChange,
  onSearchChange,
}: MastersFilterBarProps) {
  const { t } = useTranslation('masters');
  const activeCategories = orderedCategoriesOf(categories).filter((c) => c.status === 'active');

  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      {showTabs && (
        <div className="flex flex-wrap gap-1 rounded-xl border border-zinc-950/10 bg-zinc-50 p-1 dark:border-white/10 dark:bg-white/5">
          {visibleTabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => onTabChange(tab.id)}
              className={
                activeTab === tab.id
                  ? 'cursor-pointer rounded-lg bg-zinc-950 px-3 py-1.5 text-xs font-semibold text-white dark:bg-white dark:text-zinc-950'
                  : 'cursor-pointer rounded-lg px-3 py-1.5 text-xs font-semibold text-zinc-600 hover:text-zinc-950 dark:text-zinc-300 dark:hover:text-white'
              }
            >
              {t(tab.labelKey)}
            </button>
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <DirectoryStatus status={statusFilter} onChange={onStatusFilterChange} />

        {isProducts && (
          <div className="flex flex-wrap items-center gap-1.5">
            {STOCK_FILTER_OPTIONS.map((sf) => (
              <Button key={sf.id} size="xs" aria-pressed={stockFilter === sf.id} variant={stockFilter === sf.id ? 'dark' : 'outline'} onClick={() => onStockFilterChange(sf.id)}>
                {t(sf.labelKey)}
              </Button>
            ))}
            {businessUnits.length > 0 && (
              <Select
                compact
                searchable
                ariaLabel={t('page.unitFilterAria')}
                placeholder={t('page.allUnits')}
                value={businessUnitId}
                className="w-48"
                options={[
                  { value: '', label: t('page.allUnits') },
                  ...businessUnits.map((unit) => ({ value: unit.id, label: unit.code + ' · ' + unit.name })),
                ]}
                onChange={onUnitChange}
              />
            )}
            {activeCategories.length > 0 && (
              <Select
                compact
                searchable
                ariaLabel={t('page.categoryFilterAria')}
                placeholder={t('page.allCategories')}
                value={categoryId}
                className="w-48"
                options={[
                  { value: '', label: t('page.allCategories') },
                  ...activeCategories.map((c) => ({ value: c.id, label: categoryOptionLabel(c) })),
                ]}
                onChange={onCategoryChange}
              />
            )}
          </div>
        )}
      </div>

      <div className="relative w-full sm:w-64">
        <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-zinc-400" />
        <Input maxLength={120} placeholder={t('page.searchPlaceholder')} value={search} onChange={(e) => onSearchChange(e.target.value)} hasLeadingIcon />
      </div>
    </div>
  );
}
