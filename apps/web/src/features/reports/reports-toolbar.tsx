import { Search, Star } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { ParseKeys } from 'i18next';
import { Input } from '../../components/ui/input';

export interface ReportsToolbarProps {
  activeTab: string;
  favouriteCount: number;
  searchQuery: string;
  onChangeTab: (tab: string) => void;
  onChangeSearch: (query: string) => void;
}

const TABS: Array<{ id: string; labelKey: ParseKeys<'reports'> }> = [
  { id: 'favourites', labelKey: 'toolbar.favourites' },
  { id: 'general', labelKey: 'toolbar.general' },
  { id: 'analytical', labelKey: 'toolbar.analytical' },
];

export function ReportsToolbar({ activeTab, favouriteCount, searchQuery, onChangeTab, onChangeSearch }: ReportsToolbarProps) {
  const { t } = useTranslation('reports');

  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="inline-flex max-w-full overflow-x-auto rounded-lg border border-zinc-950/10 bg-zinc-100/80 p-0.5 dark:border-white/10 dark:bg-white/5">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => onChangeTab(tab.id)}
            className={
              activeTab === tab.id
                ? 'inline-flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md bg-white px-3 py-1.5 text-xs font-semibold text-zinc-950 shadow-2xs dark:bg-zinc-800 dark:text-white'
                : 'inline-flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white'
            }
          >
            {tab.id === 'favourites' && <Star className="size-3.5 shrink-0 fill-amber-400 text-amber-500" />}
            <span>{tab.id === 'favourites' ? t(tab.labelKey, { count: favouriteCount }) : t(tab.labelKey)}</span>
          </button>
        ))}
      </div>

      <div className="relative min-w-[240px] flex-1 sm:max-w-sm">
        <Search className="pointer-events-none absolute start-3 top-2.5 size-4 text-zinc-400" />
        <Input
          type="text"
          value={searchQuery}
          onChange={(e) => {
            onChangeSearch(e.target.value);

            if (e.target.value.trim() && activeTab === 'favourites') {
              onChangeTab('general');
            }
          }}
          placeholder={t('toolbar.searchPlaceholder')}
          hasLeadingIcon
        />
      </div>
    </div>
  );
}
