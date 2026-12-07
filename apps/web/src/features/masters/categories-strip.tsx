import { useState, type FormEvent } from 'react';
import { Plus, Tag } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { useCreateCategoryMutation, useUpdateCategoryMutation } from './masters.queries';
import type { CategoryMasterDto } from './masters.types';

export interface CategoriesStripProps {
  categories: CategoryMasterDto[];
}

export function CategoriesStrip({ categories }: CategoriesStripProps) {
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
      toast.success(`Category "${trimmed}" added`);
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  async function handleToggle(cat: CategoryMasterDto) {
    const next = cat.status === 'active' ? 'inactive' : 'active';

    try {
      await updateMut.mutateAsync({ id: cat.id, payload: { status: next } });
      toast.success(`Category "${cat.name}" marked ${next}`);
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  return (
    <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900/60">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Tag className="size-4 text-zinc-500" />
          <h3 className="text-xs font-semibold uppercase tracking-wide text-zinc-700 dark:text-zinc-300">
            Product Categories ({categories.length})
          </h3>
        </div>
        <form onSubmit={(e) => void handleAdd(e)} className="flex items-center gap-2">
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="New category (e.g. Batteries)"
            className="w-56"
          />
          <Button type="submit" size="xs" variant="outline" disabled={createMut.isPending || name.trim().length < 2}>
            <Plus className="size-3.5" /> Add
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
              title="Click to archive or reactivate category"
              className="cursor-pointer"
            >
              <Badge color={cat.status === 'active' ? 'emerald' : 'zinc'}>
                {cat.name}
                {cat.status !== 'active' ? ' (archived)' : ''}
              </Badge>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
