import { useState, type FormEvent } from 'react';
import { Check, CheckSquare, X } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { TableContainer } from '../../components/ui/table-container';
import type { GovernanceOverviewDto } from './governance.api';
import { useGovernanceMutations } from './governance.queries';

export interface GovernanceOpsPanelsProps {
  subTab: 'approvals' | 'tasks' | 'audit';
  data: GovernanceOverviewDto;
}

export function GovernanceOpsPanels({ subTab, data }: GovernanceOpsPanelsProps) {
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const { decideApproval, createTask, updateTask } = useGovernanceMutations();

  async function handleAddTask(e: FormEvent) {
    e.preventDefault();

    try {
      await createTask.mutateAsync({ title: newTaskTitle, dueDate: data.today });
      toast.success('Added task to Task Center');
      setNewTaskTitle('');
    } catch (error) {
      toast.error((error as Error).message);
    }
  }

  if (subTab === 'approvals') {
    return (
      <TableContainer>
        <table className="min-w-full divide-y divide-zinc-950/10 text-xs dark:divide-white/10">
          <thead className="bg-zinc-50 uppercase text-zinc-500 dark:bg-white/5 dark:text-zinc-400">
            <tr>
              <th className="px-4 py-2.5 text-start">Entity</th>
              <th className="px-4 py-2.5 text-start">Requested By</th>
              <th className="px-4 py-2.5 text-start">Notes</th>
              <th className="px-4 py-2.5 text-start">Status</th>
              <th className="px-4 py-2.5 text-end">Decision</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
            {data.approvals.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-5 text-center text-zinc-500">
                  No pending approval requests.
                </td>
              </tr>
            ) : (
              data.approvals.map((a) => (
                <tr key={a.id}>
                  <td className="px-4 py-2.5 font-mono-num font-semibold">{a.entityType}</td>
                  <td className="px-4 py-2.5">{a.requestedByName}</td>
                  <td className="px-4 py-2.5 text-zinc-500">{a.notes ?? '—'}</td>
                  <td className="px-4 py-2.5">
                    <Badge color={a.status === 'approved' ? 'emerald' : 'amber'}>{a.status}</Badge>
                  </td>
                  <td className="px-4 py-2.5 text-end">
                    {a.status === 'pending' && (
                      <div className="inline-flex gap-1.5">
                        <Button
                          size="xs"
                          onClick={() =>
                            void decideApproval
                              .mutateAsync({ approvalId: a.id, decision: 'approved' })
                              .then(() => toast.success('Approved'))
                          }
                        >
                          <Check className="size-3.5" /> Approve
                        </Button>
                        <Button
                          size="xs"
                          variant="outline"
                          onClick={() =>
                            void decideApproval
                              .mutateAsync({ approvalId: a.id, decision: 'rejected' })
                              .then(() => toast.success('Rejected'))
                          }
                        >
                          <X className="size-3.5" /> Reject
                        </Button>
                      </div>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </TableContainer>
    );
  }

  if (subTab === 'tasks') {
    return (
      <div className="space-y-4">
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => void handleAddTask(e)}>
          <div className="w-72">
            <Input
              label="New Compliance / Ops Task"
              value={newTaskTitle}
              onChange={(e) => setNewTaskTitle(e.target.value)}
              placeholder="File FBR IRIS Annex H1"
              required
            />
          </div>
          <Button type="submit" size="sm" disabled={createTask.isPending}>
            <CheckSquare className="size-4" />
            <span>Add Task</span>
          </Button>
        </form>
        <TableContainer>
          <table className="min-w-full divide-y divide-zinc-950/10 text-xs dark:divide-white/10">
            <thead className="bg-zinc-50 uppercase text-zinc-500 dark:bg-white/5 dark:text-zinc-400">
              <tr>
                <th className="px-4 py-2.5 text-start">Task</th>
                <th className="px-4 py-2.5 text-start">Due</th>
                <th className="px-4 py-2.5 text-start">Status</th>
                <th className="px-4 py-2.5 text-end">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
              {data.tasks.map((tk) => (
                <tr key={tk.id}>
                  <td className="px-4 py-2.5 font-medium">{tk.title}</td>
                  <td className="px-4 py-2.5 font-mono-num text-zinc-500">{tk.dueDate ?? '—'}</td>
                  <td className="px-4 py-2.5">
                    <Badge color={tk.status === 'done' ? 'emerald' : 'amber'}>{tk.status}</Badge>
                  </td>
                  <td className="px-4 py-2.5 text-end">
                    {tk.status !== 'done' && (
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() =>
                          void updateTask
                            .mutateAsync({ taskId: tk.id, status: 'done' })
                            .then(() => toast.success('Marked done'))
                        }
                      >
                        Mark Done
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableContainer>
      </div>
    );
  }

  return (
    <TableContainer>
      <table className="min-w-full divide-y divide-zinc-950/10 text-xs dark:divide-white/10">
        <thead className="bg-zinc-50 uppercase text-zinc-500 dark:bg-white/5 dark:text-zinc-400">
          <tr>
            <th className="px-4 py-2.5 text-start">Timestamp</th>
            <th className="px-4 py-2.5 text-start">Actor</th>
            <th className="px-4 py-2.5 text-start">Event</th>
            <th className="px-4 py-2.5 text-start">Entity</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
          {data.auditLogs.map((log) => (
            <tr key={log.id}>
              <td className="px-4 py-2.5 font-mono-num text-zinc-500">{log.createdAt.slice(0, 19).replace('T', ' ')}</td>
              <td className="px-4 py-2.5 font-medium">{log.actorName}</td>
              <td className="px-4 py-2.5">
                <Badge color="zinc">{log.eventType}</Badge>
              </td>
              <td className="px-4 py-2.5 font-mono-num">{log.entityType}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableContainer>
  );
}
