import { useState } from 'react';
import { GitBranch } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { FlatCategorySplitSuggestion } from '@tezaccount/shared';
import { apiErrorMessage } from '../../app/api-error-message';
import { Button } from '../../components/ui/button';
import { useSplitFlatCategoriesMutation } from './masters.queries';

export interface CategorySplitPreviewProps {
  suggestions: FlatCategorySplitSuggestion[];
  onClose: () => void;
}

export function CategorySplitPreview({ suggestions, onClose }: CategorySplitPreviewProps) {
  const { t } = useTranslation(['masters', 'common']);
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(
    () => new Set(suggestions.map((s) => s.categoryId))
  );
  const splitMut = useSplitFlatCategoriesMutation();

  function toggle(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);

      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }

      return next;
    });
  }

  async function handleApply() {
    const chosen = suggestions.filter((s) => selectedIds.has(s.categoryId));

    if (chosen.length === 0) {
      return;
    }

    try {
      const res = await splitMut.mutateAsync({
        items: chosen.map((s) => ({ categoryId: s.categoryId, segments: s.segments })),
      });

      toast.success(t('masters:categories.splitSuccess', { count: res.splitCount }));
      onClose();
    } catch (err) {
      toast.error(apiErrorMessage(err));
    }
  }

  return (
    <div className="space-y-3 rounded-xl border border-emerald-600/25 bg-emerald-50/40 p-3.5 dark:border-emerald-500/30 dark:bg-emerald-950/20">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold text-zinc-900 dark:text-white">
          <GitBranch className="size-3.5 text-emerald-600 dark:text-emerald-400" />
          <span>{t('masters:categories.splitTitle', { count: suggestions.length })}</span>
        </div>
        <div className="flex items-center gap-2 text-[11px]">
          <button
            type="button"
            onClick={() => setSelectedIds(new Set(suggestions.map((s) => s.categoryId)))}
            className="cursor-pointer font-medium text-emerald-700 hover:underline dark:text-emerald-400"
          >
            {t('masters:categories.selectAll')}
          </button>
          <button
            type="button"
            onClick={() => setSelectedIds(new Set())}
            className="cursor-pointer font-medium text-zinc-500 hover:underline dark:text-zinc-400"
          >
            {t('common:actions.clear')}
          </button>
        </div>
      </div>

      <p className="text-[11px] text-zinc-600 dark:text-zinc-400">{t('masters:categories.splitHint')}</p>

      <ul className="max-h-56 divide-y divide-zinc-950/5 overflow-y-auto rounded-lg border border-zinc-950/10 bg-white dark:divide-white/5 dark:border-white/10 dark:bg-zinc-900/70">
        {suggestions.map((s) => (
          <li key={s.categoryId} className="px-3 py-2 text-xs">
            <label className="flex cursor-pointer items-center gap-2.5">
              <input
                type="checkbox"
                checked={selectedIds.has(s.categoryId)}
                onChange={() => toggle(s.categoryId)}
                className="size-3.5 accent-emerald-600"
              />
              <span className="truncate text-zinc-500 line-through dark:text-zinc-400">{s.originalName}</span>
              <span className="text-zinc-400">→</span>
              <span className="truncate font-medium text-zinc-950 dark:text-white">{s.previewPath}</span>
            </label>
          </li>
        ))}
      </ul>

      <div className="flex justify-end gap-2">
        <Button size="xs" variant="outline" disabled={splitMut.isPending} onClick={onClose}>
          {t('common:actions.cancel')}
        </Button>
        <Button size="xs" variant="primary" disabled={splitMut.isPending || selectedIds.size === 0} onClick={() => void handleApply()}>
          {t('masters:categories.applySplit', { count: selectedIds.size })}
        </Button>
      </div>
    </div>
  );
}
