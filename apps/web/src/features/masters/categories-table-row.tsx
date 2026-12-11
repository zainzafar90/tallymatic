import { Archive, Check, ChevronDown, ChevronRight, FolderPlus, Pencil, RotateCcw, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { MAX_CATEGORY_DEPTH } from '@tezaccount/shared';
import { Button } from '../../components/ui/button';
import { cn } from '../../components/ui/cn';
import { Input } from '../../components/ui/input';
import { Select, type SelectOption } from '../../components/ui/select';
import { StatusBadge } from '../../components/ui/status-badge';
import type { CategoryMasterDto } from './masters.types';

export interface CategoriesTableRowProps {
  category: CategoryMasterDto;
  isExpanded: boolean;
  isEditing: boolean;
  editingName: string;
  editingParentId: string;
  parentOptions: SelectOption[];
  isBusy: boolean;
  onToggleExpand: () => void;
  onAddSubcategory: () => void;
  onChangeEditingName: (val: string) => void;
  onChangeEditingParentId: (val: string) => void;
  onStartEdit: () => void;
  onSaveEdit: () => void;
  onCancelEdit: () => void;
  onToggleStatus: () => void;
  onFilterByCategory?: (categoryId: string) => void;
}

export function CategoriesTableRow({
  category,
  isExpanded,
  isEditing,
  editingName,
  editingParentId,
  parentOptions,
  isBusy,
  onToggleExpand,
  onAddSubcategory,
  onChangeEditingName,
  onChangeEditingParentId,
  onStartEdit,
  onSaveEdit,
  onCancelEdit,
  onToggleStatus,
  onFilterByCategory,
}: CategoriesTableRowProps) {
  const { t } = useTranslation(['masters', 'common']);
  const isActive = category.status === 'active';
  const depth = category.depth ?? 0;
  const hasChildren = Boolean(category.hasChildren);
  const directCount = category.productCount ?? 0;
  const totalCount = category.subtreeProductCount ?? directCount;
  const countLabel = t('masters:categories.productsCount', { count: totalCount });

  return (
    <li className="flex flex-col gap-2.5 px-4 py-2.5 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0 flex-1" style={{ paddingInlineStart: `${Math.min(depth, 6) * 18}px` }}>
        {isEditing ? (
          <div className="flex flex-wrap items-center gap-1.5">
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
              className="h-8 min-w-[140px] flex-1 text-xs"
              autoFocus
            />
            <div className="w-44">
              <Select
                compact
                searchable
                ariaLabel={t('masters:categories.parentLabel')}
                value={editingParentId}
                options={parentOptions}
                onChange={onChangeEditingParentId}
              />
            </div>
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
          <div className="flex items-center gap-1.5">
            {hasChildren ? (
              <button
                type="button"
                aria-label={isExpanded ? t('masters:categories.collapse') : t('masters:categories.expand')}
                onClick={onToggleExpand}
                className="inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded text-zinc-500 hover:bg-zinc-950/5 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-white/10 dark:hover:text-white"
              >
                {isExpanded ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5 rtl:rotate-180" />}
              </button>
            ) : (
              <span className="inline-block size-5 shrink-0" />
            )}
            <span className={cn('truncate text-sm font-medium text-zinc-950 dark:text-white', !isActive && 'text-zinc-400 line-through dark:text-zinc-500')}>
              {category.name}
            </span>
            <StatusBadge status={category.status} />
          </div>
        )}
      </div>

      <div className="flex items-center justify-between gap-3 sm:justify-end">
        {onFilterByCategory && isActive && totalCount > 0 ? (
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
          {!isEditing && isActive && depth < MAX_CATEGORY_DEPTH && (
            <Button size="xs" variant="ghost" disabled={isBusy} title={t('masters:categories.addSub')} onClick={onAddSubcategory}>
              <FolderPlus className="size-3" /> {t('masters:categories.subShort')}
            </Button>
          )}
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
