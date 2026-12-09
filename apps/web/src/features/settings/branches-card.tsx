import { Building2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { apiErrorMessage } from '../../app/api-error-message';
import { BranchAddForm } from './branch-add-form';
import { BranchRow } from './branch-row';
import { useBranchesQuery, useUpdateBranchMutation, type BranchUpdateInput } from './branches.api';

export function BranchesCard() {
  const { t } = useTranslation('settings');
  const query = useBranchesQuery();
  const updateMut = useUpdateBranchMutation();
  const branches = query.data?.branches ?? [];

  async function handleUpdate(id: string, payload: BranchUpdateInput): Promise<boolean> {
    try {
      await updateMut.mutateAsync({ id, payload });
      toast.success(t('branches.updated'));

      return true;
    } catch (err) {
      toast.error(apiErrorMessage(err));

      return false;
    }
  }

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

      <BranchAddForm />

      <div className="divide-y divide-zinc-950/5 text-xs dark:divide-white/5">
        {branches.length === 0 ? (
          <p className="py-3 text-zinc-500">{t('branches.empty')}</p>
        ) : (
          branches.map((br) => (
            <BranchRow key={br.id} branch={br} isBusy={updateMut.isPending} onUpdate={(payload) => handleUpdate(br.id, payload)} />
          ))
        )}
      </div>
    </div>
  );
}
