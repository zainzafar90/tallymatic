import { useState, type FormEvent } from 'react';
import { CheckSquare, Plus, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { ParseKeys } from 'i18next';
import { toast } from 'sonner';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { DateText } from '../../components/ui/date-text';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { TableContainer } from '../../components/ui/table-container';
import { useSessionQuery } from '../auth/auth.queries';
import { ApprovalsPanel } from './approvals-panel';
import type { GovernanceTaskDto, TasksWorkspaceDto } from './governance.api';
import { useGovernanceMutations } from './governance.queries';
import { apiErrorMessage } from '../../app/api-error-message';

export interface GovernanceOpsPanelsProps {
  subTab: 'tasks' | 'approvals';
  data: TasksWorkspaceDto;
}

const STATUS_BADGE: Record<GovernanceTaskDto['status'], { labelKey: ParseKeys<'governance'>; color: 'amber' | 'sky' | 'emerald' }> = {
  open: { labelKey: 'tasks.status.open', color: 'amber' },
  in_progress: { labelKey: 'tasks.status.inProgress', color: 'sky' },
  done: { labelKey: 'tasks.status.done', color: 'emerald' },
};

export function GovernanceOpsPanels({ subTab, data }: GovernanceOpsPanelsProps) {
  const { t } = useTranslation(['governance', 'common']);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [assigneeId, setAssigneeId] = useState('');
  const [dueDate, setDueDate] = useState(data.today);
  const { createTask, updateTask, deleteTask } = useGovernanceMutations();
  const session = useSessionQuery();
  const canDelete = session.data?.actorRole === 'owner' || session.data?.actorRole === 'manager';

  async function handleAddTask(e: FormEvent) {
    e.preventDefault();

    try {
      await createTask.mutateAsync({
        title: title.trim(),
        description: description.trim() || undefined,
        assigneeId: assigneeId || undefined,
        dueDate: dueDate || undefined,
      });
      toast.success(t('tasks.toast.added'));
      setTitle('');
      setDescription('');
      setAssigneeId('');
    } catch (error) {
      toast.error(apiErrorMessage(error));
    }
  }

  async function handleStatusChange(taskId: string, status: GovernanceTaskDto['status']) {
    try {
      await updateTask.mutateAsync({ taskId, payload: { status } });
      toast.success(t('tasks.toast.statusChanged', { status: t(STATUS_BADGE[status].labelKey) }));
    } catch (error) {
      toast.error(apiErrorMessage(error));
    }
  }

  async function handleDelete(taskId: string) {
    try {
      await deleteTask.mutateAsync(taskId);
      toast.success(t('tasks.toast.removed'));
    } catch (error) {
      toast.error(apiErrorMessage(error));
    }
  }

  if (subTab === 'approvals') {
    return <ApprovalsPanel approvals={data.approvals} />;
  }

  return (
    <div className="space-y-4">
      <form
        onSubmit={(e) => void handleAddTask(e)}
        className="grid grid-cols-1 gap-3 rounded-xl border border-zinc-950/10 bg-white p-4 sm:grid-cols-2 lg:grid-cols-12 dark:border-white/10 dark:bg-zinc-900/60"
      >
        <div className="lg:col-span-4">
          <Input id="task-title" label={t('tasks.form.title')} value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t('tasks.form.titlePlaceholder')} required />
        </div>
        <div className="lg:col-span-3">
          <Input id="task-desc" label={t('tasks.form.notes')} value={description} onChange={(e) => setDescription(e.target.value)} placeholder={t('tasks.form.notesPlaceholder')} />
        </div>
        <div className="lg:col-span-2">
          <Select
            label={t('tasks.form.assignTo')}
            value={assigneeId}
            options={[{ value: '', label: t('tasks.form.unassigned') }, ...data.members.map((m) => ({ value: m.userId, label: m.name, description: m.roleName }))]}
            onChange={setAssigneeId}
          />
        </div>
        <div className="lg:col-span-2">
          <Input id="task-due" type="date" label={t('common:fields.dueDate')} value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
        </div>
        <div className="flex items-end lg:col-span-1">
          <Button type="submit" size="sm" className="w-full" disabled={createTask.isPending}>
            <Plus className="size-4" />
            <span>{t('common:actions.add')}</span>
          </Button>
        </div>
      </form>

      <TableContainer>
        <table className="min-w-full divide-y divide-zinc-950/10 text-xs dark:divide-white/10">
          <thead className="bg-zinc-50 uppercase text-zinc-500 dark:bg-white/5 dark:text-zinc-400">
            <tr>
              <th className="px-4 py-2.5 text-start">{t('tasks.columns.task')}</th>
              <th className="px-4 py-2.5 text-start">{t('tasks.columns.assignedTo')}</th>
              <th className="px-4 py-2.5 text-start">{t('common:fields.dueDate')}</th>
              <th className="px-4 py-2.5 text-start">{t('common:fields.status')}</th>
              <th className="px-4 py-2.5 text-end">{t('common:fields.actions')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
            {data.tasks.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-6 text-center text-zinc-500">
                  <CheckSquare className="mx-auto mb-1 size-5 opacity-40" />
                  {t('tasks.empty')}
                </td>
              </tr>
            ) : (
              data.tasks.map((tk) => {
                const badge = STATUS_BADGE[tk.status] ?? STATUS_BADGE.open;

                return (
                  <tr key={tk.id} className="hover:bg-zinc-950/[2%] dark:hover:bg-white/[2%]">
                    <td className="px-4 py-2.5">
                      <p className="font-semibold text-zinc-950 dark:text-white">{tk.title}</p>
                      {tk.description && <p className="text-[11px] text-zinc-500">{tk.description}</p>}
                    </td>
                    <td className="px-4 py-2.5 text-zinc-700 dark:text-zinc-300">{tk.assigneeName}</td>
                    <td className="px-4 py-2.5 font-mono-num text-zinc-500">
                      {tk.dueDate ? <DateText value={tk.dueDate} /> : '—'}
                    </td>
                    <td className="px-4 py-2.5"><Badge color={badge.color}>{t(badge.labelKey)}</Badge></td>
                    <td className="px-4 py-2.5 text-end">
                      <div className="inline-flex items-center gap-1.5">
                        {tk.status === 'open' && (
                          <Button size="xs" variant="outline" onClick={() => void handleStatusChange(tk.id, 'in_progress')}>
                            {t('tasks.start')}
                          </Button>
                        )}
                        {tk.status !== 'done' && (
                          <Button size="xs" variant="outline" onClick={() => void handleStatusChange(tk.id, 'done')}>
                            {t('tasks.markDone')}
                          </Button>
                        )}
                        {canDelete && (
                          <Button size="xs" variant="ghost" aria-label={t('tasks.deleteAria', { title: tk.title })} onClick={() => void handleDelete(tk.id)}>
                            <Trash2 className="size-3.5 text-rose-500" />
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </TableContainer>
    </div>
  );
}
