import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, Check, Pencil, Plus, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { requestJson } from '../../app/http-client';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { StatusBadge } from '../../components/ui/status-badge';
import { apiErrorMessage } from '../../app/api-error-message';

interface BranchDto {
  id: string;
  code: string;
  name: string;
  isDefault: boolean;
  status: string;
}

const BRANCHES_KEY = ['organization-branches'] as const;

export function BranchesCard() {
  const { t } = useTranslation(['settings', 'common']);
  const qc = useQueryClient();
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [isDefault, setIsDefault] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');

  const query = useQuery({
    queryKey: BRANCHES_KEY,
    queryFn: () => requestJson<{ branches: BranchDto[] }>('/api/organization/branches'),
  });

  const createMut = useMutation({
    mutationFn: (payload: { code: string; name: string; isDefault: boolean }) =>
      requestJson<{ ok: boolean }>('/api/organization/branches', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: BRANCHES_KEY }),
  });

  const updateMut = useMutation({
    mutationFn: (vars: { id: string; payload: { name?: string; isDefault?: boolean; status?: 'active' | 'inactive' } }) =>
      requestJson<{ ok: boolean }>(`/api/organization/branches/${vars.id}`, {
        method: 'PATCH',
        body: JSON.stringify(vars.payload),
      }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: BRANCHES_KEY }),
  });

  async function handleCreate(e: FormEvent) {
    e.preventDefault();

    try {
      await createMut.mutateAsync({ code: code.trim().toUpperCase(), name: name.trim(), isDefault });
      setCode('');
      setName('');
      setIsDefault(false);
      toast.success(t('branches.added'));
    } catch (err) {
      toast.error(apiErrorMessage(err));
    }
  }

  async function handleUpdate(id: string, payload: { name?: string; isDefault?: boolean; status?: 'active' | 'inactive' }) {
    try {
      await updateMut.mutateAsync({ id, payload });
      setEditingId(null);
      toast.success(t('branches.updated'));
    } catch (err) {
      toast.error(apiErrorMessage(err));
    }
  }

  const branches = query.data?.branches ?? [];

  return (
    <div className="rounded-xl border border-zinc-950/10 bg-white p-5 dark:border-white/10 dark:bg-zinc-900/60">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Building2 className="size-4 text-zinc-600 dark:text-zinc-300" />
          <h2 className="text-sm font-semibold text-zinc-950 dark:text-white">
            {t('branches.title', { count: branches.length })}
          </h2>
        </div>
        <span className="text-xs text-zinc-500">{t('branches.hint')}</span>
      </div>

      <form onSubmit={(e) => void handleCreate(e)} className="mb-4 flex flex-wrap items-end gap-2">
        <div className="w-28">
          <Input label={t('common:fields.code')} value={code} onChange={(e) => setCode(e.target.value)} placeholder="HRL" required />
        </div>
        <div className="min-w-48 flex-1">
          <Input label={t('branches.name')} value={name} onChange={(e) => setName(e.target.value)} placeholder={t('branches.namePlaceholder')} required />
        </div>
        <label className="flex cursor-pointer items-center gap-1.5 pb-2 text-xs text-zinc-700 dark:text-zinc-300">
          <input type="checkbox" checked={isDefault} onChange={(e) => setIsDefault(e.target.checked)} className="size-4 accent-emerald-600" />
          <span>{t('business.default')}</span>
        </label>
        <Button type="submit" size="sm" variant="outline" disabled={createMut.isPending}>
          <Plus className="size-3.5" /> {t('branches.add')}
        </Button>
      </form>

      <div className="divide-y divide-zinc-950/5 text-xs dark:divide-white/5">
        {branches.length === 0 ? (
          <p className="py-3 text-zinc-500">{t('branches.empty')}</p>
        ) : (
          branches.map((br) => (
            <div key={br.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
              <div className="flex items-center gap-2">
                <span className="font-mono-num font-semibold text-zinc-900 dark:text-white">{br.code}</span>
                {editingId === br.id ? (
                  <div className="flex items-center gap-1.5">
                    <input
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      className="rounded-md border border-zinc-950/15 bg-white px-2 py-1 text-xs text-zinc-950 dark:border-white/15 dark:bg-zinc-900 dark:text-white"
                    />
                    <Button size="xs" disabled={!editName.trim() || updateMut.isPending} onClick={() => void handleUpdate(br.id, { name: editName.trim() })}>
                      <Check className="size-3" />
                    </Button>
                    <Button size="xs" variant="ghost" onClick={() => setEditingId(null)}>
                      <X className="size-3" />
                    </Button>
                  </div>
                ) : (
                  <span className="text-zinc-700 dark:text-zinc-300">{br.name}</span>
                )}
                {br.isDefault && <Badge color="emerald">{t('business.default')}</Badge>}
                <StatusBadge status={br.status} />
              </div>
              <div className="flex items-center gap-1.5">
                {editingId !== br.id && (
                  <Button
                    size="xs"
                    variant="ghost"
                    aria-label={t('branches.renameAria', { name: br.name })}
                    onClick={() => {
                      setEditingId(br.id);
                      setEditName(br.name);
                    }}
                  >
                    <Pencil className="size-3" />
                  </Button>
                )}
                {!br.isDefault && br.status === 'active' && (
                  <Button size="xs" variant="outline" disabled={updateMut.isPending} onClick={() => void handleUpdate(br.id, { isDefault: true })}>
                    {t('branches.setDefault')}
                  </Button>
                )}
                {!br.isDefault && (
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={updateMut.isPending}
                    onClick={() => void handleUpdate(br.id, { status: br.status === 'active' ? 'inactive' : 'active' })}
                  >
                    {br.status === 'active' ? t('branches.archive') : t('branches.activate')}
                  </Button>
                )}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
