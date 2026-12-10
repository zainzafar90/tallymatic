import { useState, type FormEvent } from 'react';
import { Plus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { apiErrorMessage } from '../../app/api-error-message';
import { Button } from '../../components/ui/button';
import { cn } from '../../components/ui/cn';
import { Input } from '../../components/ui/input';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { CategoriesTableRow } from './categories-table-row';
import { useCreateCategoryMutation, useUpdateCategoryMutation } from './masters.queries';
import type { CategoryMasterDto } from './masters.types';

export interface CategoriesDrawerProps {
  isOpen: boolean;
  categories: CategoryMasterDto[];
  onClose: () => void;
  onFilterByCategory?: (categoryId: string) => void;
  onCategoryArchived?: (categoryId: string) => void;
}

type CategoryFilter = 'active' | 'inactive' | 'all';

export function CategoriesDrawer({ isOpen, categories, onClose, onFilterByCategory, onCategoryArchived }: CategoriesDrawerProps) {
  const { t } = useTranslation(['masters', 'common']);
  const [name, setName] = useState('');
  const [filter, setFilter] = useState<CategoryFilter>('active');
  const [search, setSearch] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [busyIds, setBusyIds] = useState<ReadonlySet<string>>(() => new Set());
  const createMut = useCreateCategoryMutation();
  const updateMut = useUpdateCategoryMutation();

  function setRowBusy(id: string, busy: boolean) {
    setBusyIds((prev) => {
      const next = new Set(prev);

      if (busy) {
        next.add(id);
      } else {
        next.delete(id);
      }

      return next;
    });
  }

  const activeCount = categories.filter((c) => c.status === 'active').length;
  const archivedCount = categories.length - activeCount;
  const q = search.trim().toLowerCase();
  const visibleCategories = categories.filter((cat) => {
    if (filter === 'active' && cat.status !== 'active') {
      return false;
    }

    if (filter === 'inactive' && cat.status === 'active') {
      return false;
    }

    return !q || cat.name.toLowerCase().includes(q);
  });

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

  async function handleSaveRename(cat: CategoryMasterDto) {
    const trimmed = editingName.trim();

    if (trimmed.length < 2) {
      return;
    }

    if (trimmed === cat.name) {
      setEditingId((curr) => (curr === cat.id ? null : curr));

      return;
    }

    setRowBusy(cat.id, true);

    try {
      await updateMut.mutateAsync({ id: cat.id, payload: { name: trimmed } });
      setEditingId((curr) => (curr === cat.id ? null : curr));
      toast.success(t('masters:categories.renamed', { name: trimmed }));
    } catch (err) {
      toast.error(apiErrorMessage(err));
    } finally {
      setRowBusy(cat.id, false);
    }
  }

  async function handleToggle(cat: CategoryMasterDto) {
    const next = cat.status === 'active' ? 'inactive' : 'active';

    setRowBusy(cat.id, true);

    try {
      await updateMut.mutateAsync({ id: cat.id, payload: { status: next } });

      if (next === 'inactive') {
        onCategoryArchived?.(cat.id);
      }

      toast.success(t('masters:categories.marked', { name: cat.name, status: t(`common:status.${next}`) }));
    } catch (err) {
      toast.error(apiErrorMessage(err));
    } finally {
      setRowBusy(cat.id, false);
    }
  }

  const filterTabs: Array<{ id: CategoryFilter; label: string }> = [
    { id: 'active', label: t('masters:categories.filterActive', { count: activeCount }) },
    { id: 'inactive', label: t('masters:categories.filterArchived', { count: archivedCount }) },
    { id: 'all', label: t('masters:categories.filterAll', { count: categories.length }) },
  ];

  return (
    <SheetDialog
      isOpen={isOpen}
      title={t('masters:categories.title', { count: categories.length })}
      subtitle={t('masters:categories.subtitle')}
      size="lg"
      onClose={onClose}
    >
      <div className="space-y-4">
        <form onSubmit={(e) => void handleAdd(e)} className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="flex-1">
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t('masters:categories.placeholder')}
              aria-label={t('masters:categories.placeholder')}
            />
          </div>
          <Button type="submit" size="sm" variant="primary" disabled={createMut.isPending || name.trim().length < 2}>
            <Plus className="size-4" /> {t('common:actions.add')}
          </Button>
        </form>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex rounded-lg border border-zinc-950/10 bg-zinc-100 p-0.5 dark:border-white/10 dark:bg-white/5">
            {filterTabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={cn(
                  'cursor-pointer rounded-md px-3 py-1 text-xs font-semibold transition-colors',
                  filter === tab.id
                    ? 'bg-white text-zinc-950 shadow-xs dark:bg-zinc-800 dark:text-white'
                    : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white'
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>
          {categories.length > 5 && (
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('masters:categories.searchPlaceholder')}
              className="w-full sm:w-48"
            />
          )}
        </div>

        <div className="overflow-hidden rounded-xl border border-zinc-950/10 bg-white dark:border-white/10 dark:bg-zinc-900/60">
          {visibleCategories.length === 0 ? (
            <p className="px-4 py-8 text-center text-xs text-zinc-500">
              {filter === 'inactive' ? t('masters:categories.emptyArchived') : t('masters:categories.empty')}
            </p>
          ) : (
            <ul className="divide-y divide-zinc-950/5 dark:divide-white/5">
              {visibleCategories.map((cat) => (
                <CategoriesTableRow
                  key={cat.id}
                  category={cat}
                  isEditing={editingId === cat.id}
                  editingName={editingName}
                  isBusy={busyIds.has(cat.id)}
                  onChangeEditingName={setEditingName}
                  onStartEdit={() => {
                    setEditingId(cat.id);
                    setEditingName(cat.name);
                  }}
                  onSaveEdit={() => void handleSaveRename(cat)}
                  onCancelEdit={() => setEditingId(null)}
                  onToggleStatus={() => void handleToggle(cat)}
                  onFilterByCategory={onFilterByCategory}
                />
              ))}
            </ul>
          )}
        </div>
      </div>
    </SheetDialog>
  );
}
