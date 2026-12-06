import { useState, type FormEvent } from 'react';
import { Plus, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { SectionHeader } from '../../components/ui/section-header';
import { TableContainer } from '../../components/ui/table-container';
import { GovernanceOpsPanels } from './governance-ops-panels';
import { useGovernanceMutations, useGovernanceOverview } from './governance.queries';

type GovSubTab = 'rbac' | 'policies' | 'approvals' | 'tasks' | 'audit';

const SUB_TABS: Array<{ id: GovSubTab; label: string }> = [
  { id: 'rbac', label: '124-Scope RBAC' },
  { id: 'policies', label: 'Lock Dates & Guardrails' },
  { id: 'approvals', label: 'Approvals' },
  { id: 'tasks', label: 'Task Center' },
  { id: 'audit', label: 'Audit Trail' },
];

export function GovernancePage() {
  const [subTab, setSubTab] = useState<GovSubTab>('rbac');
  const [newRoleName, setNewRoleName] = useState('');
  const query = useGovernanceOverview();
  const { createRole, updatePolicy } = useGovernanceMutations();

  if (query.isPending && !query.data) {
    return <div className="py-10 text-center text-sm text-zinc-500">Loading governance &amp; RBAC...</div>;
  }

  if (query.isError || !query.data) {
    return (
      <div className="rounded-xl border border-rose-500/20 bg-rose-500/10 p-4 text-sm text-rose-700 dark:text-rose-300">
        Failed to load governance console.
      </div>
    );
  }

  const data = query.data;

  async function handleAddRole(e: FormEvent) {
    e.preventDefault();

    try {
      await createRole.mutateAsync({ name: newRoleName });
      toast.success(`Created role ${newRoleName}`);
      setNewRoleName('');
    } catch (error) {
      toast.error((error as Error).message);
    }
  }

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Governance, RBAC & Approvals"
        subtitle="124-scope granular permissions, per-user lock dates, commercial guardrails, Task Center & immutable audit log"
        badge={
          <Badge color="emerald">
            <ShieldCheck className="size-3.5" /> {data.permissionScopeCount} RBAC Scopes
          </Badge>
        }
      />

      <div className="flex flex-wrap gap-1 rounded-xl border border-zinc-950/10 bg-zinc-50 p-1 dark:border-white/10 dark:bg-white/5">
        {SUB_TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setSubTab(tab.id)}
            className={
              subTab === tab.id
                ? 'cursor-pointer rounded-lg bg-zinc-950 px-3 py-1.5 text-xs font-semibold text-white dark:bg-white dark:text-zinc-950'
                : 'cursor-pointer rounded-lg px-3 py-1.5 text-xs font-semibold text-zinc-600 hover:text-zinc-950 dark:text-zinc-300 dark:hover:text-white'
            }
          >
            {tab.label}
          </button>
        ))}
      </div>

      {subTab === 'rbac' && (
        <div className="space-y-4">
          <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => void handleAddRole(e)}>
            <div className="w-64">
              <Input
                label="New Custom Role"
                value={newRoleName}
                onChange={(e) => setNewRoleName(e.target.value)}
                placeholder="Branch Supervisor"
                required
              />
            </div>
            <Button type="submit" size="sm" disabled={createRole.isPending}>
              <Plus className="size-4" />
              <span>Create Role</span>
            </Button>
          </form>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {data.roles.map((r) => (
              <div key={r.id} className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900/60">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-zinc-950 dark:text-white">{r.name}</p>
                  <Badge color={r.isSystemTemplate ? 'zinc' : 'emerald'}>{r.isSystemTemplate ? 'Template' : 'Custom'}</Badge>
                </div>
                <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">{r.description ?? 'Custom RBAC scope policy'}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {subTab === 'policies' && (
        <TableContainer>
          <table className="min-w-full divide-y divide-zinc-950/10 text-xs dark:divide-white/10">
            <thead className="bg-zinc-50 uppercase text-zinc-500 dark:bg-white/5 dark:text-zinc-400">
              <tr>
                <th className="px-4 py-2.5 text-start">Member</th>
                <th className="px-4 py-2.5 text-start">Role</th>
                <th className="px-4 py-2.5 text-start">Lock Mode</th>
                <th className="px-4 py-2.5 text-start">Guardrails</th>
                <th className="px-4 py-2.5 text-end">Quick Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
              {data.members.map((m) => (
                <tr key={m.policyId}>
                  <td className="px-4 py-2.5 font-medium">{m.name} ({m.email})</td>
                  <td className="px-4 py-2.5"><Badge color="zinc">{m.roleName}</Badge></td>
                  <td className="px-4 py-2.5 font-mono-num">
                    {m.lockMode === 'fixed_date' ? `Locked <= ${m.fixedLockDate}` : m.lockMode}
                  </td>
                  <td className="px-4 py-2.5">{m.hideCostAndMargin ? 'Cost Hidden' : 'Full Margin'}</td>
                  <td className="px-4 py-2.5 text-end">
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() =>
                        void updatePolicy
                          .mutateAsync({ userId: m.userId, payload: { hideCostAndMargin: !m.hideCostAndMargin } })
                          .then(() => toast.success('Updated member guardrail'))
                      }
                    >
                      Toggle Hide Cost
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableContainer>
      )}

      {(subTab === 'approvals' || subTab === 'tasks' || subTab === 'audit') && (
        <GovernanceOpsPanels subTab={subTab} data={data} />
      )}
    </div>
  );
}
