import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { requestJson } from '../../app/http-client';
import { queryKeys } from '../../app/query-keys';
import { useUrlParam } from '../../app/url-state';
import { useUrlPagedList } from '../../app/use-url-paged-list';
import { Button } from '../../components/ui/button';
import { DateText } from '../../components/ui/date-text';
import { Input } from '../../components/ui/input';
import { PageSkeleton } from '../../components/ui/page-skeleton';
import { PaginationBar } from '../../components/ui/pagination-bar';
import { QueryErrorState } from '../../components/ui/query-error-state';
import { SectionHeader } from '../../components/ui/section-header';
import { Select } from '../../components/ui/select';
import { hasAnySessionPermission, hasSessionPermission } from '../auth/auth.api';
import { useSessionQuery } from '../auth/auth.queries';
import { usePrintTemplateLabels } from '../settings/print-template-labels';
import { useOperationPrint } from './use-operation-print';

interface Documents {
  rows: Array<{ id: string; number: string; date: string; shipment: string | null; reference: string }>;
  total: number;
}

const resources = { LC: 'lc_register', LND: 'landed_cost_vouchers' };

type Kind = keyof typeof resources;

export function ShipmentDocuments({ children }: { children: React.ReactNode }) {
  const { t } = useTranslation('manufacturing');
  const { data: session } = useSessionQuery();
  const [tab, setTab] = useUrlParam('importTab', '', { push: true });
  const overview = hasAnySessionPermission(session, ['boms', 'assembly_jobs']);
  const kinds = (['LC', 'LND'] as const).filter(kind => hasSessionPermission(session, resources[kind], 'view'));
  const show = kinds.length > 0 && (tab === 'documents' || !overview);

  return (
    <div className="space-y-4">
      {overview && kinds.length > 0 && (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant={show ? 'outline' : 'dark'} aria-pressed={!show} onClick={() => setTab('')}>
            {t('documents.overview')}
          </Button>
          <Button size="sm" variant={show ? 'dark' : 'outline'} aria-pressed={show} onClick={() => setTab('documents')}>
            {t('documents.title')}
          </Button>
        </div>
      )}
      {show && kinds[0] && <DocumentRegister kinds={kinds} first={kinds[0]} />}
      {!show && overview && children}
    </div>
  );
}

function DocumentRegister({ kinds, first }: { kinds: Kind[]; first: Kind }) {
  const { t } = useTranslation('manufacturing');
  const { types } = usePrintTemplateLabels();
  const { data: session } = useSessionQuery();
  const print = useOperationPrint();
  const list = useUrlPagedList('shipment', 20);
  const [selection, setKind] = useUrlParam('shipmentType', '');
  const [sorting, setSort] = useUrlParam('shipmentSort', 'newest');
  const order = sorting === 'oldest' ? sorting : 'newest';
  const kind = kinds.find(value => value === selection) ?? first;
  const { limit, offset, q = '' } = list.params;
  const params = new URLSearchParams({ q, order, limit: String(limit), offset: String(offset) });
  const path = '/api/manufacturing/shipment-documents/' + kind + '?' + params;
  const matches = list.search.trim() === q;
  const result = useQuery({
    queryKey: [...queryKeys.manufacturingOverview, 'shipments', session?.organization?.id, session?.user.id, path],
    queryFn: ({ signal }) => requestJson<Documents>(path, { signal }),
    retry: false, enabled: matches,
  });

  const data = matches ? result.data : undefined;

  function change(set: (value: string) => void, value: string) {
    set(value);
    list.setPage(0);
  }

  return (
    <section className="space-y-4">
      <SectionHeader title={t('documents.title')} subtitle={t('documents.hint')} />
      <div className="grid gap-3 sm:grid-cols-3">
        <Select label={t('documents.type')} value={kind} onChange={value => change(setKind, value)}
          options={kinds.map(value => ({ value, label: types[value] }))} />
        <Input label={t('documents.search')} maxLength={120} value={list.search} onChange={e => list.setSearch(e.target.value)} />
        <Select label={t('documents.order')} value={order} onChange={value => change(setSort, value)}
          options={[{ value: 'newest', label: t('documents.newest') }, { value: 'oldest', label: t('documents.oldest') }]} />
      </div>
      {result.isError && matches && (
        <QueryErrorState title={t('page.loadFailed')} error={result.error} onRetry={() => void result.refetch()} />
      )}
      {!result.isError && !data && <PageSkeleton variant="table" label={t('page.loading')} />}
      {data && !result.isError && (
        <>
          {!data.rows.length && (
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <span>{t('documents.empty')}</span>
              <Button size="sm" onClick={() => list.setSearch('')}>{t('documents.reset')}</Button>
            </div>
          )}
          <ul className="divide-y divide-zinc-950/10 rounded-xl border border-zinc-950/10 dark:divide-white/10 dark:border-white/10">
            {data.rows.map(row => (
              <li key={row.id} className="flex items-center gap-3 px-4 py-3 text-sm">
                <div className="min-w-0 flex-1 space-y-1 wrap-anywhere">
                  <p><b>{row.number}</b> · <DateText value={row.date} /></p>
                  <p className="text-zinc-600 dark:text-zinc-300">{row.reference}</p>
                  {row.shipment && <p className="font-mono-num text-xs">{t('documents.shipment')} · {row.shipment}</p>}
                </div>
                {print.button(kind, row.id, row.number)}
              </li>
            ))}
          </ul>
          <PaginationBar page={list.page} pageSize={list.pageSize} total={data.total} onPageChange={list.setPage} />
        </>
      )}
      {print.preview}
    </section>
  );
}
