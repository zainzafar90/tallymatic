import { useState } from 'react';
import { CheckSquare, ShieldCheck } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { NavigateFn } from '../../app/nav-items';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { PageSkeleton } from '../../components/ui/page-skeleton';
import { SectionHeader } from '../../components/ui/section-header';
import { GovernanceOpsPanels } from './governance-ops-panels';
import { useTasksWorkspace } from './governance.queries';

type TaskTab = 'tasks' | 'approvals';

export interface GovernancePageProps {
  onNavigate?: NavigateFn;
}

export function GovernancePage({ onNavigate }: GovernancePageProps) {
  const { t } = useTranslation('governance');
  const [subTab, setSubTab] = useState<TaskTab>('tasks');
  const query = useTasksWorkspace();

  if (query.isPending && !query.data) {
    return <PageSkeleton variant="table" label={t('loading')} />;
  }

  if (query.isError || !query.data) {
    return (
      <div className="rounded-xl border border-rose-500/20 bg-rose-500/10 p-4 text-sm text-rose-700 dark:text-rose-300">
        {t('loadFailed')}
      </div>
    );
  }

  const data = query.data;
  const openCount = data.tasks.filter((tk) => tk.status !== 'done').length;
  const pendingApprovals = data.approvals.filter((a) => a.status === 'pending').length;

  return (
    <div className="space-y-6">
      <SectionHeader
        title={t('title')}
        subtitle={t('subtitle')}
        badge={
          <Badge color="emerald">
            <CheckSquare className="size-3.5" /> {t('openTasks', { count: openCount })}
          </Badge>
        }
        actions={
          onNavigate ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => onNavigate('settings', { settingsTab: 'users-roles' })}
            >
              <ShieldCheck className="size-4" />
              <span>{t('manageUsers')}</span>
            </Button>
          ) : undefined
        }
      />

      <div className="flex flex-wrap gap-1 rounded-xl border border-zinc-950/10 bg-zinc-50 p-1 dark:border-white/10 dark:bg-white/5">
        <button
          type="button"
          onClick={() => setSubTab('tasks')}
          className={
            subTab === 'tasks'
              ? 'cursor-pointer rounded-lg bg-zinc-950 px-3 py-1.5 text-xs font-semibold text-white dark:bg-white dark:text-zinc-950'
              : 'cursor-pointer rounded-lg px-3 py-1.5 text-xs font-semibold text-zinc-600 hover:text-zinc-950 dark:text-zinc-300 dark:hover:text-white'
          }
        >
          {t('tabs.tasks', { count: data.tasks.length })}
        </button>
        <button
          type="button"
          onClick={() => setSubTab('approvals')}
          className={
            subTab === 'approvals'
              ? 'cursor-pointer rounded-lg bg-zinc-950 px-3 py-1.5 text-xs font-semibold text-white dark:bg-white dark:text-zinc-950'
              : 'cursor-pointer rounded-lg px-3 py-1.5 text-xs font-semibold text-zinc-600 hover:text-zinc-950 dark:text-zinc-300 dark:hover:text-white'
          }
        >
          {t('tabs.approvals', { count: pendingApprovals })}
        </button>
      </div>

      <GovernanceOpsPanels subTab={subTab} data={data} />
    </div>
  );
}
