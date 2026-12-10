import { useState, type FormEvent } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { cn } from '../../components/ui/cn';
import type { GovernanceRoleDto } from '../governance/governance.api';

export interface RoleListCardProps {
  roles: GovernanceRoleDto[];
  selectedId: string | undefined;
  isAdding: boolean;
  canManage?: boolean;
  onSelect: (id: string) => void;
  onDelete: (id: string, name: string) => void;
  onAdd: (name: string) => Promise<boolean>;
}

const ACTIVE_TILE_CLS =
  'border-emerald-600/35 bg-emerald-50 text-zinc-950 ring-1 ring-emerald-600/15 dark:border-emerald-400/35 dark:bg-emerald-500/15 dark:text-white dark:ring-emerald-400/15';
const INACTIVE_TILE_CLS =
  'border-zinc-950/10 bg-white text-zinc-800 hover:border-zinc-950/20 hover:bg-zinc-50 dark:border-white/10 dark:bg-white/[2%] dark:text-zinc-200 dark:hover:border-white/20 dark:hover:bg-white/[5%]';

export function RoleListCard({ roles, selectedId, isAdding, canManage = true, onSelect, onDelete, onAdd }: RoleListCardProps) {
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
      <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">{t('roles.title')}</p>
      <div className="space-y-1.5">
        {roles.map((r) => {
          const active = selectedId === r.id;
          const tileCls = active ? ACTIVE_TILE_CLS : INACTIVE_TILE_CLS;
          const subCls = active
            ? 'line-clamp-2 text-[11px] leading-snug text-emerald-900/75 dark:text-emerald-200/80'
            : 'line-clamp-2 text-[11px] leading-snug text-zinc-500 dark:text-zinc-400';
          const desc = r.description ?? t('roles.customRole');

          if (r.isSystemTemplate) {
            return (
              <button
                key={r.id}
                type="button"
                aria-pressed={active}
                onClick={() => onSelect(r.id)}
                className={cn(
                  'flex w-full cursor-pointer items-start justify-between gap-2 rounded-lg border px-3 py-2 text-start text-xs transition-colors',
                  tileCls
                )}
              >
                <div className="min-w-0 flex-1">
                  <p className="font-semibold leading-snug">{r.name}</p>
                  <p className={subCls}>{desc}</p>
                </div>
                <Badge color={active ? 'emerald' : 'zinc'} className="shrink-0">{t('roles.builtIn')}</Badge>
              </button>
            );
          }

          return (
            <div
              key={r.id}
              className={cn(
                'relative flex items-start justify-between gap-2 rounded-lg border px-3 py-2 text-xs transition-colors',
                tileCls
              )}
            >
              <button
                type="button"
                aria-pressed={active}
                onClick={() => onSelect(r.id)}
                className="min-w-0 flex-1 cursor-pointer text-start after:absolute after:inset-0 after:content-['']"
              >
                <p className="font-semibold leading-snug">{r.name}</p>
                <p className={subCls}>{desc}</p>
              </button>
              {canManage && (
                <button
                  type="button"
                  aria-label={t('roles.deleteAria', { name: r.name })}
                  onClick={() => onDelete(r.id, r.name)}
                  className="relative z-10 shrink-0 cursor-pointer rounded p-1 opacity-70 hover:opacity-100"
                >
                  <Trash2 className="size-3.5" />
                </button>
              )}
            </div>
          );
        })}
      </div>

      {canManage && (
        <form onSubmit={(e) => void handleAdd(e)} className="flex items-end gap-2 border-t border-zinc-950/10 pt-3 dark:border-white/10">
          <div className="min-w-0 flex-1">
            <Input id="new-role-name" label={t('roles.newRole')} value={newRoleName} onChange={(e) => setNewRoleName(e.target.value)} placeholder={t('roles.newRolePlaceholder')} required />
          </div>
          <Button type="submit" size="sm" className="shrink-0" disabled={isAdding}>
            <Plus className="size-4" />
            <span>{t('common:actions.add')}</span>
          </Button>
        </form>
      )}
    </div>
  );
}
