import { useState, type FormEvent } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import type { GovernanceRoleDto } from '../governance/governance.api';

export interface RoleListCardProps {
  roles: GovernanceRoleDto[];
  selectedId: string | undefined;
  isAdding: boolean;
  onSelect: (id: string) => void;
  onDelete: (id: string, name: string) => void;
  onAdd: (name: string) => Promise<boolean>;
}

export function RoleListCard({ roles, selectedId, isAdding, onSelect, onDelete, onAdd }: RoleListCardProps) {
  const { t } = useTranslation(['settings', 'common']);
  const [newRoleName, setNewRoleName] = useState('');

  async function handleAdd(e: FormEvent) {
    e.preventDefault();

    if (await onAdd(newRoleName.trim())) {
      setNewRoleName('');
    }
  }

  return (
    <div className="space-y-3 rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900">
      <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500">{t('roles.title')}</p>
      <div className="space-y-1.5">
        {roles.map((r) => {
          const active = selectedId === r.id;

          return (
            <div
              key={r.id}
              className={
                active
                  ? 'flex items-center justify-between gap-2 rounded-lg bg-zinc-950 px-3 py-2 text-xs text-white dark:bg-white dark:text-zinc-950'
                  : 'flex items-center justify-between gap-2 rounded-lg border border-zinc-950/10 px-3 py-2 text-xs text-zinc-800 hover:bg-zinc-50 dark:border-white/10 dark:text-zinc-200 dark:hover:bg-white/5'
              }
            >
              <button type="button" onClick={() => onSelect(r.id)} className="min-w-0 flex-1 cursor-pointer text-start">
                <p className="truncate font-semibold">{r.name}</p>
                <p className={active ? 'truncate text-[11px] opacity-75' : 'truncate text-[11px] text-zinc-500'}>
                  {r.description ?? t('roles.customRole')}
                </p>
              </button>
              {r.isSystemTemplate ? (
                <Badge color={active ? 'emerald' : 'zinc'}>{t('roles.builtIn')}</Badge>
              ) : (
                <button
                  type="button"
                  aria-label={t('roles.deleteAria', { name: r.name })}
                  onClick={() => onDelete(r.id, r.name)}
                  className="cursor-pointer rounded p-1 opacity-70 hover:opacity-100"
                >
                  <Trash2 className="size-3.5" />
                </button>
              )}
            </div>
          );
        })}
      </div>

      <form onSubmit={(e) => void handleAdd(e)} className="flex items-end gap-2 border-t border-zinc-950/10 pt-3 dark:border-white/10">
        <div className="flex-1">
          <Input id="new-role-name" label={t('roles.newRole')} value={newRoleName} onChange={(e) => setNewRoleName(e.target.value)} placeholder={t('roles.newRolePlaceholder')} required />
        </div>
        <Button type="submit" size="sm" disabled={isAdding}>
          <Plus className="size-4" />
          <span>{t('common:actions.add')}</span>
        </Button>
      </form>
    </div>
  );
}
