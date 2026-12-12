import { ArrowDown, ArrowUp, Search, SlidersHorizontal } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AsyncMultiSelect } from '../../components/ui/async-multi-select';
import { Button } from '../../components/ui/button';
import { DatePicker } from '../../components/ui/date-picker';
import { Input } from '../../components/ui/input';
import { QueryErrorState } from '../../components/ui/query-error-state';
import { Select } from '../../components/ui/select';
import { ReportMasterFields } from '../reports/report-master-fields';
import type { useTradeRegister } from './use-trade-register';

const states = ['draft', 'pending_approval', 'approved', 'partially_paid', 'paid', 'posted', 'voided'] as const;

export function TradeRegisterFilters({ filters }: { filters: ReturnType<typeof useTradeRegister> }) {
  const { t } = useTranslation(['nav', 'common']);
  const [expanded, setExpanded] = useState(false);
  const { query, kind, status, directory, entity, sortDir } = filters;
  const data = query.data;
  const partyLabel = t(entity === 'customers' ? 'trade.anyCustomer' : 'trade.anySupplier');
  const search = t(directory ? 'trade.searchPhone' : 'trade.search');
  const types = (data?.kinds ?? []).map(value => ({ value, label: t(`trade.${value}`) }));
  const sortOptions = filters.sortKeys.map(value => ({ value, label: t(`trade.${value}`) }));
  const Direction = sortDir === 'asc' ? ArrowUp : ArrowDown;

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 items-center gap-2 md:grid-cols-4 xl:grid-cols-6">
        <div className="relative col-span-2 min-w-0">
          <Search className="pointer-events-none absolute start-3 top-2.5 size-4 text-zinc-400" />
          <Input value={filters.search} aria-label={search} placeholder={search} maxLength={120}
            hasLeadingIcon onChange={event => filters.setSearch(event.target.value)} />
        </div>
        <Select ariaLabel={t('trade.kind')} className="min-w-0" value={kind} onChange={filters.onKind}
          options={[{ value: '', label: t('trade.allTypes') }, ...types]} />
        <Select ariaLabel={t('trade.status')} className="min-w-0" value={status} onChange={filters.onStatus}
          options={[{ value: '', label: t('trade.allStates') }, ...states.map(value => ({ value, label: t(`common:status.${value}`) }))]} />
        <div className="flex min-w-0 items-center gap-1">
          <Select ariaLabel={t('trade.sort')} className="min-w-0 flex-1" value={filters.sortBy}
            options={sortOptions} onChange={filters.handleSort} />
          <Button variant="outline" aria-label={t(sortDir === 'asc' ? 'trade.descending' : 'trade.ascending')}
            onClick={() => filters.handleSort(filters.sortBy)}>
            <Direction className="size-4" />
          </Button>
        </div>
        <div className="flex items-center justify-end gap-1">
          <Button className="md:hidden" variant="outline" size="sm" aria-expanded={expanded}
            aria-controls="trade-extra-filters" onClick={() => setExpanded(!expanded)}>
            <SlidersHorizontal className="size-4" />{t('trade.filters')}{filters.extraCount > 0 && ' (' + filters.extraCount + ')'}
          </Button>
          <div className="hidden md:block">
            <Button size="sm" variant="ghost" onClick={filters.clear}>{t('trade.clear')}</Button>
          </div>
        </div>
      </div>
      <div id="trade-extra-filters" className={(expanded ? 'grid' : 'hidden') + ' grid-cols-2 items-center gap-2 md:grid md:grid-cols-4'}>
        {directory && (
          <AsyncMultiSelect
            className="col-span-2 md:col-span-1" entityType={entity} value={filters.selected}
            ariaLabel={partyLabel} allLabel={partyLabel} searchPlaceholder={t('trade.partySearch')}
            countLabel={count => t('trade.selected', { count })} clearLabel={t('trade.clear')}
            mapOption={item => ({ value: item.id, label: item.businessName, description: item.accountNumber })}
            onChange={items => filters.onParties(items.slice(0, 50).map(item => item.value).join(','))}
          />
        )}
        <DatePicker value={filters.from} ariaLabel={t('trade.from')} placeholder={t('trade.from')} onChange={filters.onFrom} />
        <DatePicker value={filters.to} ariaLabel={t('trade.to')} placeholder={t('trade.to')} onChange={filters.onTo} />
        <div className="col-span-2 flex items-center justify-between md:col-span-1 md:justify-end">
          {filters.controls}
          <Button size="sm" variant="ghost" className="md:hidden" onClick={filters.clear}>{t('trade.clear')}</Button>
        </div>
        {directory && filters.options.isError && (
          <QueryErrorState title={t('trade.fieldError')} error={filters.options.error} onRetry={() => void filters.options.refetch()} />
        )}
        {directory && (
          <ReportMasterFields choicesByField={filters.options.data} value={filters.fields}
            onChange={fields => filters.onFields(fields ? JSON.stringify(fields) : '')} />
        )}
      </div>
    </div>
  );
}
