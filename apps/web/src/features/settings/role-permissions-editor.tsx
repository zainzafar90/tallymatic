import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Plus, Save, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import type { GovernanceOverviewDto } from '../governance/governance.api';
import { useGovernanceMutations } from '../governance/governance.queries';
import { ACTION_LABELS, GROUP_TITLES } from './role-labels';

export interface RolePermissionsEditorProps {
  data: GovernanceOverviewDto;
}

export function RolePermissionsEditor({ data }: RolePermissionsEditorProps) {
  const [selectedRoleId, setSelectedRoleId] = useState(data.roles[0]?.id ?? '');
  const [selectedGroup, setSelectedGroup] = useState('sales');
  const [newRoleName, setNewRoleName] = useState('');
  const [draftMap, setDraftMap] = useState<Map<string, Set<string>>>(new Map());
  const { createRole, deleteRole, saveRolePermissions } = useGovernanceMutations();

  const selectedRole = data.roles.find((r) => r.id === selectedRoleId) ?? data.roles[0];

  useEffect(() => {
    if (!selectedRole) {
      return;
    }

    const next = new Map<string, Set<string>>();

    for (const perm of selectedRole.permissions) {
      next.set(perm.resourceKey, new Set(perm.actions));
    }

    setDraftMap(next);
  }, [selectedRole]);

  const groups = useMemo(() => [...new Set(data.permissionCatalog.map((c) => c.group))], [data.permissionCatalog]);
  const visibleScopes = useMemo(
    () => data.permissionCatalog.filter((c) => c.group === selectedGroup),
    [data.permissionCatalog, selectedGroup]
  );

  function toggleAction(resourceKey: string, action: string) {
    setDraftMap((prev) => {
      const next = new Map(prev);
      const curr = new Set(next.get(resourceKey) ?? []);

      if (curr.has(action)) {
        curr.delete(action);
      } else {
        curr.add(action);
      }

      next.set(resourceKey, curr);

      return next;
    });
  }

  async function handleAddRole(e: FormEvent) {
    e.preventDefault();

    try {
      await createRole.mutateAsync({ name: newRoleName.trim() });
      toast.success(`Created role "${newRoleName.trim()}"`);
      setNewRoleName('');
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  async function handleDeleteRole(roleId: string, roleName: string) {
    try {
      await deleteRole.mutateAsync(roleId);
      toast.success(`Deleted role "${roleName}"`);
      setSelectedRoleId(data.roles[0]?.id ?? '');
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  async function handleSavePermissions() {
    if (!selectedRole) {
      return;
    }

    const payload = visibleScopes.map((scope) => ({
      permissionGroup: scope.group,
      resourceKey: scope.resourceKey,
      actions: [...(draftMap.get(scope.resourceKey) ?? [])],
    }));

    try {
      await saveRolePermissions.mutateAsync({ roleId: selectedRole.id, permissions: payload });
      toast.success(`Saved ${GROUP_TITLES[selectedGroup] ?? selectedGroup} permissions for ${selectedRole.name}`);
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
      <div className="space-y-3 rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900">
        <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500">Staff Roles</p>
        <div className="space-y-1.5">
          {data.roles.map((r) => {
            const active = selectedRole?.id === r.id;

            return (
              <div
                key={r.id}
                className={
                  active
                    ? 'flex items-center justify-between gap-2 rounded-lg bg-zinc-950 px-3 py-2 text-xs text-white dark:bg-white dark:text-zinc-950'
                    : 'flex items-center justify-between gap-2 rounded-lg border border-zinc-950/10 px-3 py-2 text-xs text-zinc-800 hover:bg-zinc-50 dark:border-white/10 dark:text-zinc-200 dark:hover:bg-white/5'
                }
              >
                <button
                  type="button"
                  onClick={() => setSelectedRoleId(r.id)}
                  className="min-w-0 flex-1 cursor-pointer text-start"
                >
                  <p className="truncate font-semibold">{r.name}</p>
                  <p className={active ? 'truncate text-[11px] opacity-75' : 'truncate text-[11px] text-zinc-500'}>
                    {r.description ?? 'Custom role'}
                  </p>
                </button>
                {r.isSystemTemplate ? (
                  <Badge color={active ? 'emerald' : 'zinc'}>Built-in</Badge>
                ) : (
                  <button
                    type="button"
                    aria-label={`Delete ${r.name}`}
                    onClick={() => void handleDeleteRole(r.id, r.name)}
                    className="cursor-pointer rounded p-1 opacity-70 hover:opacity-100"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                )}
              </div>
            );
          })}
        </div>

        <form onSubmit={(e) => void handleAddRole(e)} className="flex items-end gap-2 border-t border-zinc-950/10 pt-3 dark:border-white/10">
          <div className="flex-1">
            <Input id="new-role-name" label="New Custom Role" value={newRoleName} onChange={(e) => setNewRoleName(e.target.value)} placeholder="e.g. Counter Cashier" required />
          </div>
          <Button type="submit" size="sm" disabled={createRole.isPending}>
            <Plus className="size-4" />
            <span>Add</span>
          </Button>
        </form>
      </div>

      <div className="space-y-4 rounded-xl border border-zinc-950/10 bg-white p-4 lg:col-span-2 dark:border-white/10 dark:bg-zinc-900">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-sm font-semibold text-zinc-950 dark:text-white">
              Permissions for {selectedRole?.name ?? 'Role'}
            </p>
            <p className="text-xs text-zinc-500">Pick a section below, check allowed actions, and click Save.</p>
          </div>
          <Button size="sm" onClick={() => void handleSavePermissions()} disabled={saveRolePermissions.isPending || !selectedRole}>
            <Save className="size-3.5" />
            <span>{saveRolePermissions.isPending ? 'Saving...' : 'Save Section'}</span>
          </Button>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {groups.map((grp) => (
            <button
              key={grp}
              type="button"
              onClick={() => setSelectedGroup(grp)}
              className={
                selectedGroup === grp
                  ? 'cursor-pointer rounded-full bg-emerald-600 px-3 py-1 text-xs font-semibold text-white'
                  : 'cursor-pointer rounded-full border border-zinc-950/10 px-3 py-1 text-xs font-medium text-zinc-600 hover:bg-zinc-50 dark:border-white/10 dark:text-zinc-300 dark:hover:bg-white/5'
              }
            >
              {GROUP_TITLES[grp] ?? grp}
            </button>
          ))}
        </div>

        <div className="divide-y divide-zinc-950/5 dark:divide-white/5">
          {visibleScopes.map((scope) => {
            const activeSet = draftMap.get(scope.resourceKey) ?? new Set<string>();

            return (
              <div key={scope.resourceKey} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                <span className="text-xs font-medium text-zinc-900 dark:text-zinc-100">{scope.label}</span>
                <div className="flex flex-wrap items-center gap-2">
                  {scope.actions.map((action) => (
                    <label key={action} className="flex cursor-pointer items-center gap-1 rounded-md border border-zinc-950/10 px-2 py-1 text-[11px] dark:border-white/10">
                      <input
                        type="checkbox"
                        checked={activeSet.has(action)}
                        onChange={() => toggleAction(scope.resourceKey, action)}
                        className="size-3.5 accent-emerald-600"
                      />
                      <span className="text-zinc-700 dark:text-zinc-300">{ACTION_LABELS[action] ?? action}</span>
                    </label>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
