import { useState } from 'react';
import { CheckSquare, ShieldCheck } from 'lucide-react';
import type { NavigateFn } from '../../app/nav-items';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { SectionHeader } from '../../components/ui/section-header';
import { GovernanceOpsPanels } from './governance-ops-panels';
import { useTasksWorkspace } from './governance.queries';

type TaskTab = 'tasks' | 'approvals';

export interface GovernancePageProps {
  onNavigate?: NavigateFn;
}

export function GovernancePage({ onNavigate }: GovernancePageProps) {
  const [subTab, setSubTab] = useState<TaskTab>('tasks');
  const query = useTasksWorkspace();

  if (query.isPending && !query.data) {
    return <div className="py-10 text-center text-sm text-zinc-500">Loading tasks and approvals...</div>;
  }

  if (query.isError || !query.data) {
    return (
      <div className="rounded-xl border border-rose-500/20 bg-rose-500/10 p-4 text-sm text-rose-700 dark:text-rose-300">
        Could not load the Task Center. Please refresh and try again.
      </div>
    );
  }

  const data = query.data;
  const openCount = data.tasks.filter((tk) => tk.status !== 'done').length;
  const pendingApprovals = data.approvals.filter((a) => a.status === 'pending').length;

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Task Center"
        subtitle="Track daily team follow-ups, tax filing reminders, and pending manager approvals."
        badge={
          <Badge color="emerald">
            <CheckSquare className="size-3.5" /> {openCount} Open Tasks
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
              <span>Manage Users &amp; Roles</span>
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
          Tasks ({data.tasks.length})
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
          Pending Approvals ({pendingApprovals})
        </button>
      </div>

      <GovernanceOpsPanels subTab={subTab} data={data} />
    </div>
  );
}
