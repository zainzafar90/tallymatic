import { useQuery } from '@tanstack/react-query';
import { TRADE_SORTS, type TradeArea, type TradeRegister } from '@tezaccount/shared';
import { requestJson } from '../../app/http-client';
import { queryKeys } from '../../app/query-keys';
import { useShellSummary } from '../../app/shell-summary.queries';
import { useActiveBranch } from '../../app/use-active-branch';
import { useUrlParam } from '../../app/url-state';
import { useUrlPagedList } from '../../app/use-url-paged-list';
import { useRegisterRanges } from '../../components/ui/register-ranges';
import { nextSortState, type SortDir } from '../../components/ui/sortable-header';
import { canViewPurchaseAmounts, hasSessionPermission } from '../auth/auth.api';
import { useSessionQuery } from '../auth/auth.queries';
import { useMastersSearch, type SearchPartyHit } from '../masters/masters-search.api';

function readFields(raw: string): string[][] | undefined {
  if (raw) {
    try {
      const data: unknown = JSON.parse(raw);

      if (Array.isArray(data) && data.length === 4 && data.every(set => Array.isArray(set) && set.every(v => typeof v === 'string'))) {
        return data;
      }
    } catch {
      return undefined;
    }
  }

  return undefined;
}

export function useTradeRegister(area: TradeArea) {
  const { data: session } = useSessionQuery();
  const summary = useShellSummary(Boolean(session?.organization));
  const { activeBranch } = useActiveBranch();
  const branchId = activeBranch?.id ?? null;
  const list = useUrlPagedList('', 50);
  const [partyKey, setPartyKey] = useUrlParam('partyIds', '');
  const [from, setFrom] = useUrlParam('dateFrom', '');
  const [to, setTo] = useUrlParam('dateTo', '');
  const [kind, setKind] = useUrlParam('kind', '');
  const [status, setStatus] = useUrlParam('status', '');
  const [fieldKey, setFieldKey] = useUrlParam('masterFields', '');
  const [sort, setSort] = useUrlParam('sortBy', 'date');
  const [dir, setDir] = useUrlParam('sortDir', 'desc');
  const sales = area === 'sales';
  const entity: 'customers' | 'suppliers' = sales ? 'customers' : 'suppliers';
  const directory = hasSessionPermission(session, entity, 'view');
  const money = sales || canViewPurchaseAmounts(session);
  const resetPage = () => list.setPage(0);
  const ranges = useRegisterRanges({ amount: money, balance: money, documents: true, resetPage });
  const partyIds = directory && partyKey ? partyKey.split(',') : [];
  const parties = useMastersSearch<SearchPartyHit>(entity, '', partyIds.length > 0, 50, { ids: partyIds });
  const sortKeys = TRADE_SORTS.filter(k => money || (k !== 'total' && k !== 'remaining'));
  const sortBy = sortKeys.find(k => k === sort) ?? 'date';
  const sortDir: SortDir = dir === 'asc' ? 'asc' : 'desc';
  const values = {
    ...list.params, ...ranges.params, dateFrom: from, dateTo: to, kind, status, sortBy, sortDir,
    partyIds: partyIds.join(','), masterFields: directory ? fieldKey : '',
  };
  const search = new URLSearchParams();

  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && value !== '') {
      search.set(key, String(value));
    }
  }

  const root = sales ? queryKeys.salesRegister : queryKeys.purchases;
  const query = useQuery({
    queryKey: [...root, 'all', session?.organization?.id, session?.user.id, branchId, search.toString()],
    queryFn: ({ signal }) => requestJson<TradeRegister>(`/api/${area}/all?${search}`, { signal, branchId }),
    enabled: Boolean(session && summary.data), staleTime: 0, retry: false,
  });
  const options = useQuery({
    queryKey: [...queryKeys.masters, 'trade-fields', session?.organization?.id, session?.user.id, area],
    queryFn: ({ signal }) => requestJson<string[][]>(`/api/${area}/all/fields`, { signal }),
    enabled: directory, staleTime: 60_000, retry: false,
  });

  function change(set: (value: string) => void) {
    return (value: string) => {
      set(value);
      resetPage();
    };
  }

  function handleSort(key: string) {
    const next = nextSortState(sortBy, sortDir, key, ['date', 'total', 'remaining'].includes(key) ? 'desc' : 'asc');

    setSort(next.sortBy);
    setDir(next.sortDir);
    resetPage();
  }

  function clear() {
    list.setSearch('');
    setKind('');
    setStatus('');
    setFrom('');
    setTo('');
    setFieldKey('');
    setPartyKey('');
    ranges.clear();
  }

  const selected = partyIds.map(value => {
    const hit = parties.data?.items.find(item => item.id === value);

    return { value, label: hit?.businessName ?? value, description: hit?.accountNumber };
  });

  return {
    ...list, query, summary, options, directory, entity, selected, sortKeys, sortBy, sortDir, clear, handleSort,
    extraCount: [from, to, partyKey, fieldKey, ...Object.values(ranges.params)].filter(Boolean).length,
    fields: readFields(fieldKey), kind, status, from, to, controls: ranges.controls,
    onFields: change(setFieldKey), onParties: change(setPartyKey), onKind: change(setKind),
    onStatus: change(setStatus), onFrom: change(setFrom), onTo: change(setTo),
  };
}
