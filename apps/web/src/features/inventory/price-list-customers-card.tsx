import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { apiErrorMessage } from '../../app/api-error-message';
import { Input } from '../../components/ui/input';
import { PaginationBar } from '../../components/ui/pagination-bar';
import { QueryErrorState } from '../../components/ui/query-error-state';
import type { PriceListDto } from './price-lists.api';
import { useAssignPriceListCustomersMutation, usePriceListCustomers } from './price-lists.queries';
import { usePriceListPage, usePriceListPageBounds } from './use-price-list-page';

export function PriceListCustomersCard({ active }: { active: PriceListDto }) {
  const { t } = useTranslation('inventory');
  const paging = usePriceListPage('customer', 20);
  const query = usePriceListCustomers(active.id, paging.filter);

  usePriceListPageBounds(paging, query);

  const mutation = useAssignPriceListCustomersMutation();
  const loading = paging.isSearchPending || query.isFetching;

  async function toggle(customerId: string, assigned: boolean) {
    try {
      await mutation.mutateAsync({ id: active.id, customerId, assigned });
      toast.success(t('priceLists.toast.customersUpdated'));
    } catch (err) {
      toast.error(apiErrorMessage(err));
    }
  }

  return (
    <div className="space-y-3 rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900/60">
      <h3 className="text-sm font-semibold text-zinc-950 dark:text-white">{t('priceLists.assignedHeading')}</h3>
      <Input
        aria-label={t('priceLists.searchCustomers')}
        placeholder={t('priceLists.searchCustomers')}
        maxLength={120}
        value={paging.search}
        onChange={(e) => paging.onSearch(e.target.value)}
      />
      {query.isError && <QueryErrorState title={t('priceLists.loadFailed')} error={query.error} onRetry={() => void query.refetch()} />}
      {query.isPending && <p className="text-xs text-zinc-500">{t('priceLists.loading')}</p>}
      {query.data?.total === 0 && <p className="text-xs text-zinc-500">{t('priceLists.noMatches')}</p>}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" aria-busy={loading}>
        {query.data?.customers.map((c) => (
          <label key={c.id} className="flex cursor-pointer items-center justify-between rounded-lg border border-zinc-950/5 px-3 py-2 text-xs hover:bg-zinc-950/[2%] dark:border-white/5 dark:hover:bg-white/[3%]">
            <span className="truncate font-medium text-zinc-800 dark:text-zinc-200">{c.name} ({c.accountNumber})</span>
            <input
              type="checkbox"
              checked={c.assigned}
              disabled={mutation.isPending || loading || (!c.assigned && active.status !== 'active')}
              onChange={(e) => void toggle(c.id, e.target.checked)}
              className="size-4 cursor-pointer accent-emerald-600"
            />
          </label>
        ))}
      </div>
      <PaginationBar {...paging.pagination} total={query.data?.total ?? 0} />
    </div>
  );
}
