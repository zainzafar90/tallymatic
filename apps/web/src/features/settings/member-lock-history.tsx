import { useTranslation } from 'react-i18next';
import { formatKarachiTimestamp } from '../../app/format-date';
import { ApiHttpError } from '../../app/http-client';
import { usePageParam } from '../../app/use-page-param';
import { useUrlParam } from '../../app/url-state';
import { Button } from '../../components/ui/button';
import { PageSkeleton } from '../../components/ui/page-skeleton';
import { PaginationBar } from '../../components/ui/pagination-bar';
import { QueryErrorState } from '../../components/ui/query-error-state';
import { Select } from '../../components/ui/select';
import type { GovernanceMemberDto } from '../governance/governance.api';
import { MemberLockLabel } from './member-lock-label';
import { useLockHistory } from './member-locks.api';

export function MemberLockHistory({ members }: { members: GovernanceMemberDto[] }) {
  const { t } = useTranslation(['settings', 'common']);
  const [policyId, setPolicyId] = useUrlParam('lockMember', '');
  const [page, setPage] = usePageParam('lockPage');
  const query = useLockHistory(policyId, page);
  const targets = new Map(members.map(m => [m.policyId, m]));
  const actors = new Map(members.map(m => [m.userId, m.name]));
  const options = [
    { value: '', label: t('locks.everyone') },
    ...members.map(m => ({ value: m.policyId, label: m.name, description: m.email })),
  ];

  if (query.error instanceof ApiHttpError && query.error.status === 403) {
    return <p role="alert" className="text-sm">{t('locks.historyRestricted')}</p>;
  }

  return (
    <>
      <Select label={t('users.columns.member')} options={options} value={policyId} onChange={value => {
        setPolicyId(value);
        setPage(0);
      }} />
      {query.isPending && <PageSkeleton variant="table" label={t('users.loading')} />}
      {query.isError && <QueryErrorState title={t('locks.failed')} error={query.error} onRetry={() => void query.refetch()} />}
      {query.data && (
        <>
          {query.data.rows.length === 0 && <p className="text-sm">{t('locks.noHistory')}</p>}
          <ol className="divide-y divide-zinc-950/10 dark:divide-white/10">
            {query.data.rows.map(row => {
              const member = targets.get(row.policyId ?? '');
              const actor = actors.get(row.actorId ?? '') ?? t('locks.unknown');

              return (
                <li key={row.id} className="grid gap-2 py-3 text-sm wrap-anywhere md:grid-cols-3">
                  <div>
                    <b>{member?.name ?? t('locks.unknown')}</b>
                    <span className="block text-xs text-zinc-600 dark:text-zinc-300">{member?.email}</span>
                  </div>
                  <div>
                    {row.snapshot && <p className="text-xs">{t('locks.snapshot')}</p>}
                    {row.before && <span className="block text-xs"><MemberLockLabel lock={row.before} /> →</span>}
                    <MemberLockLabel lock={row.after} />
                  </div>
                  <div>
                    <span>{actor}</span>
                    <time className="block text-xs text-zinc-600 dark:text-zinc-300" dateTime={row.createdAt}>
                      {formatKarachiTimestamp(row.createdAt)} PKT
                    </time>
                  </div>
                </li>
              );
            })}
          </ol>
          <PaginationBar page={page} pageSize={20} total={query.data.total} onPageChange={setPage} />
        </>
      )}
      {(page > 0 || policyId) && <Button variant="outline" size="sm" onClick={() => {
        setPolicyId('');
        setPage(0);
      }}>{t('common:actions.clear')}</Button>}
    </>
  );
}
