import { forwardRef, type FormEvent } from 'react';
import { Plus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { PaginationBar } from '../../components/ui/pagination-bar';
import type { PriceListPage } from './use-price-list-page';
import type { PriceListDto } from './price-lists.api';

export interface PriceListsSidebarProps {
  priceLists: PriceListDto[];
  paging: PriceListPage;
  total: number;
  activeId: string | undefined;
  newName: string;
  newDesc: string;
  isCreating: boolean;
  onNameChange: (value: string) => void;
  onDescChange: (value: string) => void;
  onCreate: (e: FormEvent) => void;
  onSelect: (id: string) => void;
}

export const PriceListsSidebar = forwardRef<HTMLDivElement, PriceListsSidebarProps>(function PriceListsSidebar(
  { priceLists, paging, total, activeId, newName, newDesc, isCreating, onNameChange, onDescChange, onCreate, onSelect },
  ref
) {
  const { t } = useTranslation(['inventory', 'common']);

  return (
    <div ref={ref} className="space-y-4 lg:col-span-4">
      <form onSubmit={onCreate} className="space-y-3 rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900/60">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">{t('priceLists.create.heading')}</h3>
        <Input label={t('priceLists.create.name')} placeholder={t('priceLists.create.namePlaceholder')} value={newName} onChange={(e) => onNameChange(e.target.value)} required />
        <Input label={t('priceLists.create.description')} placeholder={t('priceLists.create.descriptionPlaceholder')} value={newDesc} onChange={(e) => onDescChange(e.target.value)} />
        <Button type="submit" size="xs" variant="primary" disabled={isCreating}>
          <Plus className="size-3.5" /> {t('priceLists.create.submit')}
        </Button>
      </form>

      <Input
        aria-label={t('priceLists.searchLists')}
        placeholder={t('priceLists.searchLists')}
        maxLength={120}
        value={paging.search}
        onChange={(e) => paging.onSearch(e.target.value)}
      />
      <div className="divide-y divide-zinc-950/5 overflow-hidden rounded-xl border border-zinc-950/10 bg-white dark:divide-white/5 dark:border-white/10 dark:bg-zinc-900/60">
        {priceLists.length === 0 ? (
          <p className="p-4 text-xs text-zinc-500">{paging.search ? t('priceLists.noMatches') : t('priceLists.empty')}</p>
        ) : (
          priceLists.map((pl) => (
            <button
              key={pl.id}
              type="button"
              onClick={() => onSelect(pl.id)}
              className={
                activeId === pl.id
                  ? 'flex w-full cursor-pointer items-center justify-between bg-emerald-50/80 px-4 py-3 text-start dark:bg-emerald-500/15'
                  : 'flex w-full cursor-pointer items-center justify-between px-4 py-3 text-start hover:bg-zinc-950/[3%] dark:hover:bg-white/5'
              }
            >
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-zinc-950 dark:text-white">{pl.name}</p>
                <p className="text-[11px] text-zinc-500">{t('priceLists.summary', {
                  rates: t('priceLists.rateCount', { count: pl.productCount }),
                  customers: t('priceLists.customerCount', { count: pl.customerCount }),
                })}</p>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {pl.isDefault && <Badge color="emerald">{t('priceLists.actions.defaultBadge')}</Badge>}
                <Badge color="zinc">{pl.status === 'active' ? t('common:status.active') : t('common:status.inactive')}</Badge>
              </div>
            </button>
          ))
        )}
      </div>
      <PaginationBar {...paging.pagination} total={total} />
    </div>
  );
});
