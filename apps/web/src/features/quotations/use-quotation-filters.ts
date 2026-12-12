import { isoYearMonth, monthDateRange } from '../../app/format-date';
import { useDebouncedValue } from '../../app/use-debounced-value';
import { useUrlPagedList } from '../../app/use-url-paged-list';
import { useUrlParam } from '../../app/url-state';
import { parseIsoDate } from '../../components/ui/date-picker-utils';
import { useRegisterRanges } from '../../components/ui/register-ranges';
import type { SelectOption } from '../../components/ui/select';
import { nextSortState, type SortDir } from '../../components/ui/sortable-header';
import { useMastersSearch, type SearchPartyHit } from '../masters/masters-search.api';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SORT_KEYS = ['date', 'number', 'reference', 'customer', 'qty', 'total', 'status'];
const STATUSES = ['pending_approval', 'awaiting_acceptance', 'accepted', 'review_rejected', 'customer_declined', 'in_progress', 'ordered', 'invoiced', 'rejected'] as const;

export function useQuotationFilters() {
  const list = useUrlPagedList('', 50);
  const [customerKey, setCustomerKey] = useUrlParam('customerIds', '');
  const [single, setSingle] = useUrlParam('customerId', '');
  const [from, setFrom] = useUrlParam('dateFrom', '');
  const [to, setTo] = useUrlParam('dateTo', '');
  const [mobile, setMobile] = useUrlParam('mobile', '');
  const [state, setState] = useUrlParam('status', 'all');
  const [sort, setSort] = useUrlParam('sortBy', 'date');
  const [direction, setDirection] = useUrlParam('sortDir', 'desc');
  const debouncedMobile = useDebouncedValue(mobile, 220);
  const resetPage = () => list.setPage(0);
  const ranges = useRegisterRanges({ amount: true, documents: true, resetPage });
  const customerIds = (customerKey || single).split(',').filter(id => UUID.test(id)).slice(0, 50);
  const selected = useMastersSearch<SearchPartyHit>('customers', '', customerIds.length > 0, 50, { ids: customerIds });
  const customers = customerIds.map(value => {
    const hit = selected.data?.items.find(customer => customer.id === value);

    return { value, label: hit?.businessName ?? value, description: hit?.accountNumber };
  });
  const status = STATUSES.find(value => value === state) ?? 'all';
  const dateFrom = from.length === 10 && parseIsoDate(from) ? from : undefined;
  const dateTo = to.length === 10 && parseIsoDate(to) ? to : undefined;
  const sortBy = SORT_KEYS.includes(sort) ? sort : 'date';
  const sortDir: SortDir = direction === 'asc' ? 'asc' : 'desc';
  const hasFilters = Boolean(list.search || customers.length || dateFrom || dateTo || mobile
    || status !== 'all' || Object.values(ranges.params).some(Boolean));

  function handleSort(key: string) {
    const next = nextSortState(sortBy, sortDir, key);

    setSort(next.sortBy);
    setDirection(next.sortDir);
    resetPage();
  }

  function change(set: (value: string) => void) {
    return (value: string) => {
      set(value);
      resetPage();
    };
  }

  function selectCustomers(options: SelectOption[]) {
    setSingle('');
    setCustomerKey(options.slice(0, 50).map(option => option.value).join(','));
    resetPage();
  }

  function selectMonth(offset: number) {
    const range = monthDateRange(isoYearMonth(offset));

    setFrom(range.from);
    setTo(range.to);
    resetPage();
  }

  function clear() {
    list.setSearch('');
    selectCustomers([]);
    setMobile('');
    setFrom('');
    setTo('');
    setState('all');
    ranges.clear();
  }

  return {
    ...list, customers, selectCustomers, mobile, selectMonth, hasFilters, clear, controls: ranges.controls,
    setMobile: change(setMobile), setFrom: change(setFrom), setTo: change(setTo), setStatus: change(setState),
    sortBy, sortDir, handleSort,
    params: {
      ...list.params, ...ranges.params, q: list.params.q?.slice(0, 120),
      customerIds, status, dateFrom, dateTo, mobile: debouncedMobile.trim().slice(0, 40) || undefined,
      sortBy: sortBy === 'date' && sortDir === 'desc' ? undefined : sortBy, sortDir,
    } as const,
  };
}
