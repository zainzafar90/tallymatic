import { useEffect, useMemo, useState } from 'react';
import { Save } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Button } from '../../components/ui/button';
import type { GovernanceOverviewDto } from '../governance/governance.api';
import { useGovernanceMutations } from '../governance/governance.queries';
import { ACTION_KEYS, GROUP_KEYS, resourceLabelKey } from './role-labels';
import { RoleListCard } from './role-list-card';
import { apiErrorMessage } from '../../app/api-error-message';

export interface RolePermissionsEditorProps {
  data: GovernanceOverviewDto;
  canManage?: boolean;
}

export function RolePermissionsEditor({ data, canManage = true }: RolePermissionsEditorProps) {
  const { t } = useTranslation(['settings', 'common']);
  const [selectedRoleId, setSelectedRoleId] = useState(data.roles[0]?.id ?? '');
  const [selectedGroup, setSelectedGroup] = useState('sales');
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

  function actionLabel(action: string): string {
    const key = ACTION_KEYS[action];

    return key ? t(key) : action;
  }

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

  function scopeLabel(scope: { resourceKey: string; label: string }): string {
    const key = resourceLabelKey(scope.resourceKey);

    return key ? t(key) : scope.label;
  }

  function groupLabel(group: string): string {
    const key = GROUP_KEYS[group];

    return key ? t(key) : group;
  }

  async function handleAddRole(name: string): Promise<boolean> {
    try {
      await createRole.mutateAsync({ name });
      toast.success(t('roles.created', { name }));

      return true;
    } catch (err) {
      toast.error(apiErrorMessage(err));

      return false;
    }
  }

  async function handleDeleteRole(roleId: string, roleName: string) {
    try {
      await deleteRole.mutateAsync(roleId);
      toast.success(t('roles.deleted', { name: roleName }));
      setSelectedRoleId(data.roles[0]?.id ?? '');
    } catch (err) {
      toast.error(apiErrorMessage(err));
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
      toast.success(t('roles.saved', { group: groupLabel(selectedGroup), role: selectedRole.name }));
    } catch (err) {
      toast.error(apiErrorMessage(err));
    }
  }

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
      <RoleListCard
        roles={data.roles}
        selectedId={selectedRole?.id}
        isAdding={createRole.isPending}
        canManage={canManage}
        onSelect={setSelectedRoleId}
        onDelete={(id, name) => void handleDeleteRole(id, name)}
        onAdd={handleAddRole}
      />

      <div className="space-y-4 rounded-xl border border-zinc-950/10 bg-white p-4 lg:col-span-2 dark:border-white/10 dark:bg-zinc-900">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-sm font-semibold text-zinc-950 dark:text-white">
              {t('roles.permissionsFor', { name: selectedRole?.name ?? t('roles.fallbackName') })}
            </p>
            <p className="text-xs text-zinc-500">{t('roles.hint')}</p>
          </div>
          {canManage && (
            <Button size="sm" onClick={() => void handleSavePermissions()} disabled={saveRolePermissions.isPending || !selectedRole}>
              <Save className="size-3.5" />
              <span>{saveRolePermissions.isPending ? t('common:states.saving') : t('roles.saveSection')}</span>
            </Button>
          )}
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
              {groupLabel(grp)}
            </button>
          ))}
        </div>

        <div className="divide-y divide-zinc-950/5 dark:divide-white/5">
          {visibleScopes.map((scope) => {
            const activeSet = draftMap.get(scope.resourceKey) ?? new Set<string>();

            return (
              <div key={scope.resourceKey} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                <span className="text-xs font-medium text-zinc-900 dark:text-zinc-100">{scopeLabel(scope)}</span>
                <div className="flex flex-wrap items-center gap-2">
                  {scope.actions.map((action) => (
                    <label key={action} className="flex cursor-pointer items-center gap-1 rounded-md border border-zinc-950/10 px-2 py-1 text-[11px] dark:border-white/10">
                      <input
                        type="checkbox"
                        checked={activeSet.has(action)}
                        disabled={!canManage}
                        onChange={() => toggleAction(scope.resourceKey, action)}
                        className="size-3.5 accent-emerald-600"
                      />
                      <span className="text-zinc-700 dark:text-zinc-300">{actionLabel(action)}</span>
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
