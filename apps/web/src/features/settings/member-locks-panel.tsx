import { useState } from 'react';
import { History, LockKeyhole } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useUrlParam } from '../../app/url-state';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { PageSkeleton } from '../../components/ui/page-skeleton';
import { QueryErrorState } from '../../components/ui/query-error-state';
import { useSessionQuery } from '../auth/auth.queries';
import type { GovernanceMemberDto } from '../governance/governance.api';
import { useGovernanceOverview } from '../governance/governance.queries';
import { MemberLockEditor } from './member-lock-editor';
import { MemberLockHistory } from './member-lock-history';
import { MemberLockLabel } from './member-lock-label';

export function MemberLocksPanel() {
  const { t } = useTranslation('settings');
  const { data: session } = useSessionQuery();

  if (!(session?.isOrgAdmin ?? session?.actorRole === 'owner')) {
    return <p className="p-4 text-sm">{t('locks.restricted')}</p>;
  }

  return <LockWorkspace />;
}

function LockWorkspace() {
  const { t } = useTranslation(['settings', 'common']);
  const overview = useGovernanceOverview();
  const [view, setView] = useUrlParam('lockView', '');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<GovernanceMemberDto[]>([]);
  const [editing, setEditing] = useState(false);
  const history = view === 'history';
  const term = search.toLowerCase().trim();
  const matches = overview.data?.members.filter(m => m.status === 'active' &&
    [m.name, m.email, m.roleName].some(s => s.toLowerCase().includes(term))) ?? [];

  function toggle(member: GovernanceMemberDto, checked: boolean) {
    setSelected(prev => checked ? [...prev, member] : prev.filter(m => m.policyId !== member.policyId));
  }

  if (overview.isPending) {
    return <PageSkeleton variant="table" label={t('users.loading')} />;
  }

  if (overview.isError) {
    return <QueryErrorState title={t('users.restricted')} error={overview.error} onRetry={() => void overview.refetch()} />;
  }

  return (
    <section className="space-y-4 rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">{history ? t('locks.history') : t('hub.tabs.lockDates')}</h2>
        <Button size="sm" variant="outline" onClick={() => setView(history ? '' : 'history')}>
          {history ? <LockKeyhole className="size-4" /> : <History className="size-4" />}
          {history ? t('hub.tabs.lockDates') : t('locks.history')}
        </Button>
      </header>
      {history ? <MemberLockHistory members={overview.data.members} /> : (
        <>
          <p className="text-sm text-zinc-600 dark:text-zinc-300">{t('locks.description')}</p>
          <div className="flex flex-wrap items-center gap-2">
            <div className="min-w-0 flex-1 basis-48">
              <Input type="search" aria-label={t('locks.search')} placeholder={t('locks.search')}
                value={search} onChange={e => setSearch(e.target.value)} />
            </div>
            {!!selected.length && <Button variant="ghost" size="sm" onClick={() => setSelected([])}>{t('common:actions.clear')}</Button>}
            <Button size="sm" disabled={!selected.length} onClick={() => setEditing(true)}>
              {t('locks.edit', { count: selected.length })}
            </Button>
          </div>
          {matches.length === 0 && <p className="p-5 text-center text-sm">{t('locks.empty')}</p>}
          <div className="max-h-[60dvh] divide-y divide-zinc-950/10 overflow-y-auto dark:divide-white/10">
            {matches.map(m => {
              const checked = selected.some(row => row.policyId === m.policyId);

              return (
                <label key={m.policyId} className="flex cursor-pointer items-center gap-3 p-2.5 has-checked:bg-emerald-500/10">
                  <input type="checkbox" checked={checked} disabled={!checked && selected.length >= 250}
                    onChange={e => toggle(m, e.target.checked)} className="size-4 shrink-0 accent-emerald-600" />
                  <span className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-1 text-sm wrap-anywhere">
                    <span>
                      <strong>{m.name}</strong>
                      <span className="block text-xs text-zinc-600 dark:text-zinc-300">{m.email} · {m.roleName}</span>
                    </span>
                    <span className="text-xs font-medium"><MemberLockLabel lock={m} /></span>
                  </span>
                </label>
              );
            })}
          </div>
          {selected.length >= 250 && <p role="status">{t('locks.limit')}</p>}
          {editing && <MemberLockEditor members={selected} onClose={clear => {
            setEditing(false);

            if (clear) {
              setSelected([]);
            }
          }} />}
        </>
      )}
    </section>
  );
}
