import { useState, type FormEvent } from 'react';
import { Plus, Tag } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { useCreateCategoryMutation, useUpdateCategoryMutation } from './masters.queries';
import type { CategoryMasterDto } from './masters.types';
import { apiErrorMessage } from '../../app/api-error-message';

export interface CategoriesStripProps {
  categories: CategoryMasterDto[];
}

export function CategoriesStrip({ categories }: CategoriesStripProps) {
  const { t } = useTranslation(['masters', 'common']);
  const [name, setName] = useState('');
  const createMut = useCreateCategoryMutation();
  const updateMut = useUpdateCategoryMutation();

  async function handleAdd(e: FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();

    if (trimmed.length < 2) {
      return;
    }

    try {
      await createMut.mutateAsync({ name: trimmed });
      setName('');
      toast.success(t('masters:categories.added', { name: trimmed }));
    } catch (err) {
      toast.error(apiErrorMessage(err));
    }
  }

  async function handleToggle(cat: CategoryMasterDto) {
    const next = cat.status === 'active' ? 'inactive' : 'active';

    try {
      await updateMut.mutateAsync({ id: cat.id, payload: { status: next } });
      toast.success(t('masters:categories.marked', { name: cat.name, status: t(`common:status.${next}`) }));
    } catch (err) {
      toast.error(apiErrorMessage(err));
    }
  }

  return (
    <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900/60">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Tag className="size-4 text-zinc-500" />
          <h3 className="text-xs font-semibold uppercase tracking-wide text-zinc-700 dark:text-zinc-300">
            {t('masters:categories.title', { count: categories.length })}
          </h3>
        </div>
        <form onSubmit={(e) => void handleAdd(e)} className="flex items-center gap-2">
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t('masters:categories.placeholder')}
            className="w-56"
          />
          <Button type="submit" size="xs" variant="outline" disabled={createMut.isPending || name.trim().length < 2}>
            <Plus className="size-3.5" /> {t('common:actions.add')}
          </Button>
        </form>
      </div>
      {categories.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {categories.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => void handleToggle(cat)}
              title={t('masters:categories.toggleTitle')}
              className="cursor-pointer"
            >
              <Badge color={cat.status === 'active' ? 'emerald' : 'zinc'}>
                {cat.status !== 'active' ? t('masters:categories.archivedName', { name: cat.name }) : cat.name}
              </Badge>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
