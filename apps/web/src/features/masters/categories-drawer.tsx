import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { isCategoryDescendant, MAX_CATEGORY_DEPTH, suggestOctalCategorySplits } from '@tezaccount/shared';
import { apiErrorMessage } from '../../app/api-error-message';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { CategoriesDrawerToolbar, type CategoryFilter } from './categories-drawer-toolbar';
import { CategoriesTableRow } from './categories-table-row';
import { categoryOptionLabel, orderedCategoriesOf } from './category-options';
import { CategorySplitPreview } from './category-split-preview';
import { useCreateCategoryMutation, useUpdateCategoryMutation } from './masters.queries';
import type { CategoryMasterDto } from './masters.types';

export interface CategoriesDrawerProps {
  isOpen: boolean;
  categories: CategoryMasterDto[];
  onClose: () => void;
  onFilterByCategory?: (categoryId: string) => void;
  onCategoryArchived?: (categoryId: string) => void;
}

export function CategoriesDrawer({ isOpen, categories, onClose, onFilterByCategory, onCategoryArchived }: CategoriesDrawerProps) {
  const { t } = useTranslation(['masters', 'common']);
  const [name, setName] = useState('');
  const [parentId, setParentId] = useState('');
  const [filter, setFilter] = useState<CategoryFilter>('active');
  const [search, setSearch] = useState('');
  const [showSplitPreview, setShowSplitPreview] = useState(false);
  const [collapsedIds, setCollapsedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [editingParentId, setEditingParentId] = useState('');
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

  function toggleCollapsed(id: string) {
    setCollapsedIds((prev) => {
      const next = new Set(prev);

      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }

      return next;
    });
  }

  const ordered = orderedCategoriesOf(categories);
  const activeCount = ordered.filter((c) => c.status === 'active').length;
  const archivedCount = ordered.length - activeCount;
  const splitSuggestions = suggestOctalCategorySplits(ordered);
  const q = search.trim().toLowerCase();
  const activeParentOptions = [
    { value: '', label: t('masters:categories.topLevel') },
    ...ordered
      .filter((c) => c.status === 'active' && (c.depth ?? 0) < MAX_CATEGORY_DEPTH)
      .map((c) => ({ value: c.id, label: categoryOptionLabel(c) })),
  ];
  const visibleCategories = ordered.filter((cat) => {
    if (filter === 'active' && cat.status !== 'active') {
      return false;
    }

    if (filter === 'inactive' && cat.status === 'active') {
      return false;
    }

    if (q) {
      return cat.name.toLowerCase().includes(q) || categoryOptionLabel(cat).toLowerCase().includes(q);
    }

    const ancestors = (cat.path || `/${cat.id}/`).split('/').filter(Boolean).slice(0, -1);

    return !ancestors.some((aid) => collapsedIds.has(aid));
  });

  async function handleAdd(e: FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();

    if (trimmed.length < 2) {
      return;
    }

    try {
      await createMut.mutateAsync({ name: trimmed, parentId: parentId || null });
      setName('');
      toast.success(t('masters:categories.added', { name: trimmed }));
    } catch (err) {
      toast.error(apiErrorMessage(err));
    }
  }

  async function handleSaveEdit(cat: CategoryMasterDto) {
    const trimmed = editingName.trim();
    const nextParent = editingParentId || null;
    const prevParent = cat.parentId ?? null;

    if (trimmed.length < 2) {
      return;
    }

    if (trimmed === cat.name && nextParent === prevParent) {
      setEditingId((curr) => (curr === cat.id ? null : curr));

      return;
    }

    setRowBusy(cat.id, true);

    try {
      await updateMut.mutateAsync({ id: cat.id, payload: { name: trimmed, parentId: nextParent } });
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

  return (
    <SheetDialog isOpen={isOpen} title={t('masters:categories.title', { count: ordered.length })} subtitle={t('masters:categories.subtitle')} size="xl" onClose={onClose}>
      <div className="space-y-4">
        <CategoriesDrawerToolbar
          name={name} parentId={parentId} parentOptions={activeParentOptions} isAdding={createMut.isPending}
          filter={filter} activeCount={activeCount} archivedCount={archivedCount} totalCount={ordered.length}
          search={search} splitSuggestionCount={splitSuggestions.length} showSplitPreview={showSplitPreview}
          onNameChange={setName} onParentChange={setParentId} onAdd={(e) => void handleAdd(e)}
          onFilterChange={setFilter} onSearchChange={setSearch} onToggleSplitPreview={() => setShowSplitPreview((v) => !v)}
        />

        {showSplitPreview && splitSuggestions.length > 0 && (
          <CategorySplitPreview suggestions={splitSuggestions} onClose={() => setShowSplitPreview(false)} />
        )}

        <div className="overflow-hidden rounded-xl border border-zinc-950/10 bg-white dark:border-white/10 dark:bg-zinc-900/60">
          {visibleCategories.length === 0 ? (
            <p className="px-4 py-8 text-center text-xs text-zinc-500">{filter === 'inactive' ? t('masters:categories.emptyArchived') : t('masters:categories.empty')}</p>
          ) : (
            <ul className="divide-y divide-zinc-950/5 dark:divide-white/5">
              {visibleCategories.map((cat) => (
                <CategoriesTableRow
                  key={cat.id} category={cat} isExpanded={!collapsedIds.has(cat.id)}
                  isEditing={editingId === cat.id} editingName={editingName} editingParentId={editingParentId}
                  parentOptions={[
                    { value: '', label: t('masters:categories.topLevel') },
                    ...ordered.filter((c) => c.status === 'active' && !isCategoryDescendant(c, cat)).map((c) => ({ value: c.id, label: categoryOptionLabel(c) })),
                  ]}
                  isBusy={busyIds.has(cat.id)} onToggleExpand={() => toggleCollapsed(cat.id)}
                  onAddSubcategory={() => {
                    setParentId(cat.id);
                    setCollapsedIds((prev) => {
                      const next = new Set(prev);

                      next.delete(cat.id);

                      return next;
                    });
                  }}
                  onChangeEditingName={setEditingName} onChangeEditingParentId={setEditingParentId}
                  onStartEdit={() => {
                    setEditingId(cat.id);
                    setEditingName(cat.name);
                    setEditingParentId(cat.parentId ?? '');
                  }}
                  onSaveEdit={() => void handleSaveEdit(cat)} onCancelEdit={() => setEditingId(null)}
                  onToggleStatus={() => void handleToggle(cat)} onFilterByCategory={onFilterByCategory}
                />
              ))}
            </ul>
          )}
        </div>
      </div>
    </SheetDialog>
  );
}
