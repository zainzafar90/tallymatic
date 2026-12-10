import { Archive, Check, Pencil, RotateCcw, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/ui/button';
import { cn } from '../../components/ui/cn';
import { Input } from '../../components/ui/input';
import { StatusBadge } from '../../components/ui/status-badge';
import type { CategoryMasterDto } from './masters.types';

export interface CategoriesTableRowProps {
  category: CategoryMasterDto;
  isEditing: boolean;
  editingName: string;
  isBusy: boolean;
  onChangeEditingName: (val: string) => void;
  onStartEdit: () => void;
  onSaveEdit: () => void;
  onCancelEdit: () => void;
  onToggleStatus: () => void;
  onFilterByCategory?: (categoryId: string) => void;
}

export function CategoriesTableRow({
  category,
  isEditing,
  editingName,
  isBusy,
  onChangeEditingName,
  onStartEdit,
  onSaveEdit,
  onCancelEdit,
  onToggleStatus,
  onFilterByCategory,
}: CategoriesTableRowProps) {
  const { t } = useTranslation(['masters', 'common']);
  const isActive = category.status === 'active';
  const prodCount = category.productCount ?? 0;
  const countLabel = t('masters:categories.productsCount', { count: prodCount });

  return (
    <li className="flex flex-col gap-2.5 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0 flex-1">
        {isEditing ? (
          <div className="flex items-center gap-1.5">
            <Input
              value={editingName}
              onChange={(e) => onChangeEditingName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  onSaveEdit();
                } else if (e.key === 'Escape') {
                  onCancelEdit();
                }
              }}
              className="h-8 text-xs"
              autoFocus
            />
            <Button
              size="xs"
              variant="primary"
              disabled={isBusy || editingName.trim().length < 2}
              aria-label={t('common:actions.save')}
              onClick={onSaveEdit}
            >
              <Check className="size-3.5" />
            </Button>
            <Button size="xs" variant="ghost" disabled={isBusy} aria-label={t('common:actions.cancel')} onClick={onCancelEdit}>
              <X className="size-3.5" />
            </Button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <span className={cn('truncate text-sm font-medium text-zinc-950 dark:text-white', !isActive && 'text-zinc-400 line-through dark:text-zinc-500')}>
              {category.name}
            </span>
            <StatusBadge status={category.status} />
          </div>
        )}
      </div>

      <div className="flex items-center justify-between gap-3 sm:justify-end">
        {onFilterByCategory && isActive && prodCount > 0 ? (
          <button
            type="button"
            onClick={() => onFilterByCategory(category.id)}
            className="cursor-pointer font-mono-num text-xs font-semibold text-emerald-700 underline-offset-2 hover:underline dark:text-emerald-400"
          >
            {countLabel}
          </button>
        ) : (
          <span className="font-mono-num text-xs text-zinc-500 dark:text-zinc-400">{countLabel}</span>
        )}

        <div className="inline-flex items-center gap-1">
          {!isEditing && (
            <Button size="xs" variant="outline" disabled={isBusy} onClick={onStartEdit}>
              <Pencil className="size-3" /> {t('common:actions.edit')}
            </Button>
          )}
          <Button size="xs" variant="ghost" disabled={isBusy} onClick={onToggleStatus}>
            {isActive ? (
              <>
                <Archive className="size-3" /> {t('masters:table.archive')}
              </>
            ) : (
              <>
                <RotateCcw className="size-3" /> {t('masters:table.activate')}
              </>
            )}
          </Button>
        </div>
      </div>
    </li>
  );
}
